// The Insider tab's read: a stock's ownership changes in HoldingsDb, newest
// published first, a row for each holder with its transactions summed, in
// pages of 50 (spec apinrdw/kumora#1150, tickets #1151 and #1152). The KSEI
// moves among them are ksei-moves.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"
import { HolderKey } from "@/domain/holdings"
import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"
import {
  type InsiderRow,
  type OwnershipChangesPage,
  stockOwnershipChanges,
} from "@/server/ownership-changes/stock-page"
import { FIRST_DISCLOSURE_DAY } from "@/server/disclosures/disclosure-day"
import { OWNERSHIP_PARSER_VERSION } from "@/server/ownership-changes/version"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

interface SeededTransaction {
  readonly kind: "buy" | "sell" | "other"
  readonly ownership?: "direct" | "indirect" | null
  readonly shares: number | null
  readonly price: number | null
  readonly date: string | null
  readonly purpose: string | null
}

interface SeededHolder {
  readonly holder: string
  readonly director?: 0 | 1 | null
  readonly sharesBefore?: number | null
  readonly sharesAfter?: number | null
  readonly percentBefore?: number | null
  readonly percentAfter?: number | null
  readonly addsUp?: boolean
  readonly transactions?: ReadonlyArray<SeededTransaction>
}

interface SeededChange {
  readonly key: string
  readonly stock: string | null
  readonly publishedAt: string
  readonly path?: string
  // Its Indonesian version's title in ArchiveDb; no version when undefined.
  readonly title?: string | null
  readonly holders: ReadonlyArray<SeededHolder>
}

// A read of an ownership change published on `day`, of the current parser
// version unless `version` says otherwise.
interface SeededRead {
  readonly day: string
  readonly outcome?: "parsed" | "failed"
  readonly version?: string
}

// A disclosure the index holds, published on `day`: an ownership change's
// Indonesian version unless it says otherwise.
interface SeededDisclosure {
  readonly day: string
  readonly category?: string | null
  readonly language?: "id" | "en"
}

const BBCA = StockCode.make("BBCA")

const world = (
  changes: ReadonlyArray<SeededChange>,
  reads: ReadonlyArray<SeededRead> = [],
  indexed: ReadonlyArray<SeededDisclosure> = []
) => {
  const holdings = memoryHoldingsDb()
  const archive = memoryArchiveDb()
  const run = (sql: string, ...params: ReadonlyArray<string | number | null>) =>
    holdings.database.prepare(sql).run(...params)
  reads.forEach((each, index) =>
    run(
      "INSERT INTO ownership_change_read (disclosure_key, day, stock_code, " +
        "outcome, parser_version, cost_ticks, read_at) " +
        "VALUES (?, ?, 'BBCA', ?, ?, 0, 'x')",
      `${each.day.replaceAll("-", "")}090000-R${String(index).padStart(3, "0")}`,
      each.day,
      each.outcome ?? "parsed",
      each.version ?? OWNERSHIP_PARSER_VERSION
    )
  )
  indexed.forEach((each, index) =>
    archive.database
      .prepare(
        "INSERT INTO disclosure_version (disclosure_key, language, day, " +
          "object_key, stored_at, category) VALUES (?, ?, ?, 'x', 'y', ?)"
      )
      .run(
        `${each.day.replaceAll("-", "")}090000-I${String(index).padStart(5, "0")}`,
        each.language ?? "id",
        each.day,
        each.category === undefined ? "ownership-change" : each.category
      )
  )
  for (const change of changes) {
    run(
      "INSERT INTO ownership_change VALUES (?, ?, ?, ?, ?, 'sha', ?, 'v', ?)",
      change.key,
      change.stock,
      change.publishedAt.slice(0, 10),
      change.publishedAt,
      change.path ?? `/StaticData/${change.key.slice(0, 14)}.pdf`,
      Number(change.holders.every(({ addsUp = true }) => addsUp)),
      change.publishedAt
    )
    if (change.title !== undefined)
      archive.database
        .prepare(
          "INSERT INTO disclosure_version (disclosure_key, language, day, " +
            "object_key, stored_at, title) VALUES (?, 'id', ?, 'x', 'y', ?)"
        )
        .run(change.key, change.publishedAt.slice(0, 10), change.title)
    change.holders.forEach((holder, index) => {
      run(
        "INSERT INTO ownership_change_holder VALUES " +
          "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        change.key,
        index + 1,
        holder.holder,
        holder.holder.toLowerCase(),
        holder.director === undefined ? 1 : holder.director,
        holder.sharesBefore === undefined ? 1000 : holder.sharesBefore,
        holder.sharesAfter === undefined ? 1500 : holder.sharesAfter,
        holder.percentBefore === undefined ? 1 : holder.percentBefore,
        holder.percentAfter === undefined ? 1.5 : holder.percentAfter,
        Number(holder.addsUp ?? true)
      )
      ;(holder.transactions ?? []).forEach((each, number) =>
        run(
          "INSERT INTO ownership_change_transaction VALUES " +
            "(?, ?, ?, ?, ?, ?, ?, ?, ?)",
          change.key,
          index + 1,
          number + 1,
          each.kind,
          each.ownership === undefined ? "direct" : each.ownership,
          each.shares,
          each.price,
          each.date,
          each.purpose
        )
      )
    })
  }
  return Object.assign(
    Layer.mergeAll(holdings.layer, archive.layer, memoryBrokerTotalsDb().layer),
    { archive }
  )
}

const read = (
  changes: ReadonlyArray<SeededChange>,
  page?: PageKey,
  code: StockCode = BBCA,
  filter: InsiderFilter = {}
) =>
  stockOwnershipChanges(code, page, filter).pipe(Effect.provide(world(changes)))

const keyOf = (text: string) => DisclosureKey.make(text)

// `n` changes of BBCA, a holder each, every three published in one second,
// so the page boundaries fall inside ties.
const many = (n: number): ReadonlyArray<SeededChange> =>
  Array.from({ length: n }, (_, index) => {
    const second = Math.floor(index / 3)
    const mm = String(Math.floor(second / 60)).padStart(2, "0")
    const ss = String(second % 60).padStart(2, "0")
    return {
      key: `2026111009${mm}${ss}-${String(index).padStart(4, "0")}`,
      stock: "BBCA",
      publishedAt: `2026-11-10T02:${mm}:${ss}.000Z`,
      holders: [{ holder: `Holder ${index}` }],
    }
  })

// Ownership changes indexed and none read: catching up, back to no day.
const NOTHING_READ = { caughtUp: false, readBack: undefined } as const

// The filed rows of `rows`.
const filedOf = (rows: ReadonlyArray<InsiderRow>) =>
  rows.flatMap((row) => (row.kind === "filed" ? [row] : []))

// The keys of a page's rows, in order.
const keys = (page: OwnershipChangesPage) =>
  page.rows.map((row) => (row.kind === "filed" ? row.disclosure : row.key))

describe("the Insider tab's read", () => {
  it.effect(
    "sums a holder's transactions on its row: counts, volume-weighted prices over stated ones, days, purposes and an indirect one",
    () =>
      Effect.gen(function* () {
        const page = yield* read([
          {
            key: "20261110093000-0001",
            stock: "BBCA",
            publishedAt: "2026-11-10T02:30:00.000Z",
            path: "/StaticData/NewsAndAnnouncement/a.pdf",
            holders: [
              {
                holder: "Budi Santoso",
                sharesBefore: 10_000,
                sharesAfter: 12_500,
                percentBefore: 3.44,
                percentAfter: 4.3,
                transactions: [
                  {
                    kind: "buy",
                    shares: 1000,
                    price: 9000,
                    date: "2026-11-05",
                    purpose: "Investasi",
                  },
                  {
                    kind: "buy",
                    ownership: "indirect",
                    shares: 3000,
                    price: 9400,
                    date: "2026-11-03",
                    purpose: "Investasi",
                  },
                  // No price: counted, out of the average.
                  {
                    kind: "buy",
                    shares: 500,
                    price: null,
                    date: "2026-11-06",
                    purpose: null,
                  },
                  {
                    kind: "sell",
                    shares: 2000,
                    price: 9600,
                    date: "2026-11-04",
                    purpose: "Repo",
                  },
                  {
                    kind: "other",
                    ownership: null,
                    shares: 1000,
                    price: null,
                    date: null,
                    purpose: "Hibah",
                  },
                ],
              },
            ],
          },
        ])
        assert.deepStrictEqual(page.rows, [
          {
            kind: "filed",
            disclosure: keyOf("20261110093000-0001"),
            number: 1,
            day: WibDate.make("2026-11-10"),
            publishedAt: "2026-11-10T02:30:00.000Z",
            holder: "Budi Santoso",
            holderKey: HolderKey.make("budi santoso"),
            role: "director-or-commissioner",
            sharesBefore: 10_000,
            sharesAfter: 12_500,
            percentBefore: 3.44,
            percentAfter: 4.3,
            netChange: 2500,
            buys: 3,
            sells: 1,
            others: 1,
            // (1,000 × 9,000 + 3,000 × 9,400) / 4,000
            averageBuyPrice: 9300,
            averageSellPrice: 9600,
            firstDay: "2026-11-03",
            lastDay: "2026-11-06",
            purposes: ["Investasi", "Repo", "Hibah"],
            indirect: true,
            addsUp: true,
            correction: false,
            sources: [
              {
                label: "IDX",
                url: "https://www.idx.id/StaticData/NewsAndAnnouncement/a.pdf",
              },
            ],
            ksei: undefined,
            brokers: { brokers: [], days: 4, named: 0, reasons: ["no-data"] },
            // In the order filed.
            transactions: [
              {
                kind: "buy",
                shares: 1000,
                price: 9000,
                day: "2026-11-05",
                purpose: 0,
                broker: { _tag: "Unnamed", reason: "no-data" },
              },
              {
                kind: "buy",
                shares: 3000,
                price: 9400,
                day: "2026-11-03",
                purpose: 0,
                broker: { _tag: "Unnamed", reason: "no-data" },
              },
              {
                kind: "buy",
                shares: 500,
                price: undefined,
                day: "2026-11-06",
                purpose: undefined,
                broker: { _tag: "Unnamed", reason: "no-data" },
              },
              {
                kind: "sell",
                shares: 2000,
                price: 9600,
                day: "2026-11-04",
                purpose: 1,
                broker: { _tag: "Unnamed", reason: "no-data" },
              },
              {
                kind: "other",
                shares: 1000,
                price: undefined,
                day: undefined,
                purpose: 2,
                broker: undefined,
              },
            ],
          },
        ])
      })
  )

  it.effect(
    "leaves out what the ownership change doesn't state: net change with either side unstated, a price with no stated one, the role",
    () =>
      Effect.gen(function* () {
        const page = yield* read([
          {
            key: "20261110093000-0001",
            stock: "BBCA",
            publishedAt: "2026-11-10T02:30:00.000Z",
            holders: [
              {
                holder: "A",
                director: null,
                sharesBefore: null,
                percentBefore: null,
                transactions: [
                  {
                    kind: "sell",
                    shares: 100,
                    price: null,
                    date: null,
                    purpose: null,
                  },
                ],
              },
              { holder: "B", director: 0, sharesAfter: null },
            ],
          },
        ])
        const [a, b] = page.rows
        assert.deepInclude(a, {
          role: "not-stated",
          sharesBefore: undefined,
          percentBefore: undefined,
          netChange: undefined,
          sells: 1,
          averageBuyPrice: undefined,
          averageSellPrice: undefined,
          firstDay: undefined,
          lastDay: undefined,
          purposes: [],
          indirect: false,
        })
        // A holder the ownership change says is neither, with no transactions.
        assert.deepInclude(b, {
          number: 2,
          role: "neither",
          sharesAfter: undefined,
          netChange: undefined,
          buys: 0,
          sells: 0,
          others: 0,
        })
      })
  )

  it.effect("marks a holder whose figures don't add up", () =>
    Effect.gen(function* () {
      const page = yield* read([
        {
          key: "20261110093000-0001",
          stock: "BBCA",
          publishedAt: "2026-11-10T02:30:00.000Z",
          holders: [{ holder: "A", addsUp: false }, { holder: "B" }],
        },
      ])
      assert.deepStrictEqual(
        filedOf(page.rows).map(({ holder, addsUp }) => [holder, addsUp]),
        [
          ["A", false],
          ["B", true],
        ]
      )
    })
  )

  it.effect(
    "tags a correction by its Indonesian title's correction markers, and keeps the original listed",
    () =>
      Effect.gen(function* () {
        const titled = (key: string, title: string | null | undefined) => ({
          key: `202611100900${key}`,
          stock: "BBCA",
          publishedAt: `2026-11-10T02:00:${key.slice(0, 2)}.000Z`,
          title,
          holders: [{ holder: String(title) }],
        })
        const page = yield* read([
          titled("00-0001", "Laporan Kepemilikan Saham"),
          titled("01-0002", "Laporan Kepemilikan Saham (KOREKSI)"),
          titled("02-0003", "Ralat Laporan Kepemilikan Saham"),
          titled("03-0004", "Koreksi atas Laporan Kepemilikan Saham"),
          titled("04-0005", "Revisi: Laporan Kepemilikan Saham"),
          // IDX's own mark of a published listing, no correction.
          titled("05-0006", "Laporan Kepemilikan Saham (Publish)"),
          // No title read, or no Indonesian version stored.
          titled("06-0007", null),
          titled("07-0008", undefined),
        ])
        assert.deepStrictEqual(
          filedOf(page.rows).map(({ holder, correction }) => [
            holder,
            correction,
          ]),
          [
            ["undefined", false],
            ["null", false],
            ["Laporan Kepemilikan Saham (Publish)", false],
            ["Revisi: Laporan Kepemilikan Saham", true],
            ["Koreksi atas Laporan Kepemilikan Saham", true],
            ["Ralat Laporan Kepemilikan Saham", true],
            ["Laporan Kepemilikan Saham (KOREKSI)", true],
            ["Laporan Kepemilikan Saham", false],
          ]
        )
      })
  )

  it.effect(
    "reads a page's titles and the oldest ownership change from ArchiveDb in one batch, beside the stock's splits",
    () =>
      Effect.gen(function* () {
        const layer = world(
          many(60).map((change) => ({ ...change, title: "Laporan" }))
        )
        yield* stockOwnershipChanges(BBCA, undefined, {}).pipe(
          Effect.provide(layer)
        )
        assert.strictEqual(layer.archive.batches, 2)
        assert.strictEqual(layer.archive.statements.length, 3)
        yield* stockOwnershipChanges(
          StockCode.make("BBRI"),
          undefined,
          {}
        ).pipe(Effect.provide(layer))
        assert.strictEqual(layer.archive.batches, 4)
      })
  )

  it.effect(
    "lists only the stock's, newest published first, a holder a row in the ownership change's order",
    () =>
      Effect.gen(function* () {
        const page = yield* read([
          {
            key: "20261101090000-0001",
            stock: "BBCA",
            publishedAt: "2026-11-01T02:00:00.000Z",
            holders: [{ holder: "Old" }],
          },
          {
            key: "20261110090000-0002",
            stock: "BBCA",
            publishedAt: "2026-11-10T02:00:00.000Z",
            holders: [{ holder: "New 1" }, { holder: "New 2" }],
          },
          {
            key: "20261111090000-0003",
            stock: "BBRI",
            publishedAt: "2026-11-11T02:00:00.000Z",
            holders: [{ holder: "Other stock" }],
          },
          {
            key: "20261112090000-0004",
            stock: null,
            publishedAt: "2026-11-12T02:00:00.000Z",
            holders: [{ holder: "No stock" }],
          },
        ])
        assert.deepStrictEqual(
          page.rows.map(({ holder }) => holder),
          ["New 1", "New 2", "Old"]
        )
        assert.isUndefined(page.older)
        assert.isUndefined(page.newer)
      })
  )

  it.effect("reads nothing for a stock with none", () =>
    Effect.gen(function* () {
      const page = yield* read(many(5), undefined, StockCode.make("BBRI"))
      assert.deepStrictEqual(page, {
        rows: [],
        older: undefined,
        newer: undefined,
        catchUp: { caughtUp: true },
        brokers: [],
      })
    })
  )

  it.effect(
    "pages 50 changes at a time, Older to the end and Newer back, none twice or skipped across tied published instants",
    () =>
      Effect.gen(function* () {
        const changes = many(130)
        // Stored out of order, so no tie reads in the order it was stored.
        const layer = world(
          changes.flatMap((_, index) => changes[(index * 37) % 130] ?? [])
        )
        const at = (page?: PageKey) =>
          stockOwnershipChanges(BBCA, page, {}).pipe(Effect.provide(layer))
        const expected = [...changes]
          .sort((a, b) =>
            a.publishedAt === b.publishedAt
              ? a.key < b.key
                ? 1
                : -1
              : a.publishedAt < b.publishedAt
                ? 1
                : -1
          )
          .map(({ key }) => key)

        const first = yield* at()
        assert.deepStrictEqual(keys(first), expected.slice(0, 50))
        assert.isUndefined(first.newer)
        assert.deepStrictEqual(first.older, {
          older: keyOf(expected[49] ?? ""),
        })

        const second = yield* at(first.older)
        assert.deepStrictEqual(keys(second), expected.slice(50, 100))
        assert.deepStrictEqual(second.newer, {
          newer: keyOf(expected[50] ?? ""),
        })

        const third = yield* at(second.older)
        assert.deepStrictEqual(keys(third), expected.slice(100))
        assert.isUndefined(third.older)

        // Newer from the last page, then from the second, back to the first.
        const back = yield* at(third.newer)
        assert.deepStrictEqual(keys(back), expected.slice(50, 100))
        assert.deepStrictEqual(back.older, { older: keyOf(expected[99] ?? "") })
        const top = yield* at(back.newer)
        assert.deepStrictEqual(keys(top), expected.slice(0, 50))
        assert.isUndefined(top.newer)
        assert.deepStrictEqual(top.older, first.older)
      })
  )

  it.effect(
    "a page key no change has reads nothing and links the newest page",
    () =>
      Effect.gen(function* () {
        for (const page of [
          { older: keyOf("20990101000000-NONE") },
          { newer: keyOf("20990101000000-NONE") },
        ])
          assert.deepStrictEqual(yield* read(many(5), page), {
            rows: [],
            older: undefined,
            newer: {},
            catchUp: { caughtUp: true },
            brokers: [],
          })
      })
  )
})

describe("the Insider tab's filters", () => {
  const trade = (
    kind: SeededTransaction["kind"],
    date = "2026-11-05"
  ): SeededTransaction => ({
    kind,
    shares: 100,
    price: 9000,
    date,
    purpose: null,
  })

  // Two changes, each holder a row: a director who bought, one who sold, a
  // holder who is neither and both bought and sold, one of unstated role
  // with only an other transaction, and the buyer again in the older one.
  const CHANGES: ReadonlyArray<SeededChange> = [
    {
      key: "20261110090000-0002",
      stock: "BBCA",
      publishedAt: "2026-11-10T02:00:00.000Z",
      holders: [
        { holder: "Budi", director: 1, transactions: [trade("buy")] },
        { holder: "Sari", director: 1, transactions: [trade("sell")] },
        {
          holder: "Dana Fund",
          director: 0,
          transactions: [trade("buy"), trade("sell")],
        },
        { holder: "Anon", director: null, transactions: [trade("other")] },
      ],
    },
    {
      key: "20261101090000-0001",
      stock: "BBCA",
      publishedAt: "2026-11-01T02:00:00.000Z",
      holders: [
        { holder: "Budi", director: 1, transactions: [trade("sell")] },
        { holder: "Rina", director: 0 },
      ],
    },
    // Another stock's holder of the same key.
    {
      key: "20261111090000-0003",
      stock: "BBRI",
      publishedAt: "2026-11-11T02:00:00.000Z",
      holders: [{ holder: "Budi", director: 1, transactions: [trade("buy")] }],
    },
  ]

  const rowsOf = (filter: InsiderFilter) =>
    read(CHANGES, undefined, BBCA, filter).pipe(
      Effect.map((page) =>
        filedOf(page.rows).map(
          ({ disclosure, holder }) => `${disclosure} ${holder}`
        )
      )
    )

  const NEW = "20261110090000-0002"
  const OLD = "20261101090000-0001"

  it.effect(
    "keeps only the rows of directors and commissioners, of holders with a buy, or with a sell",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* rowsOf({}), [
          `${NEW} Budi`,
          `${NEW} Sari`,
          `${NEW} Dana Fund`,
          `${NEW} Anon`,
          `${OLD} Budi`,
          `${OLD} Rina`,
        ])
        assert.deepStrictEqual(
          yield* rowsOf({ role: "director-or-commissioner" }),
          [`${NEW} Budi`, `${NEW} Sari`, `${OLD} Budi`]
        )
        assert.deepStrictEqual(yield* rowsOf({ hasBuy: true }), [
          `${NEW} Budi`,
          `${NEW} Dana Fund`,
        ])
        assert.deepStrictEqual(yield* rowsOf({ hasSell: true }), [
          `${NEW} Sari`,
          `${NEW} Dana Fund`,
          `${OLD} Budi`,
        ])
      })
  )

  it.effect("keeps only a holder key's rows, of this stock", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* rowsOf({ holder: HolderKey.make("budi") }),
        [`${NEW} Budi`, `${OLD} Budi`]
      )
      assert.deepStrictEqual(
        yield* rowsOf({ holder: HolderKey.make("nobody") }),
        []
      )
    })
  )

  it.effect(
    "combines filters: a row passes each, its own transactions counted",
    () =>
      Effect.gen(function* () {
        // Budi's buy and Sari's sell are not one director's buy and sell.
        assert.deepStrictEqual(yield* rowsOf({ hasBuy: true, hasSell: true }), [
          `${NEW} Dana Fund`,
        ])
        assert.deepStrictEqual(
          yield* rowsOf({ role: "director-or-commissioner", hasSell: true }),
          [`${NEW} Sari`, `${OLD} Budi`]
        )
        assert.deepStrictEqual(
          yield* rowsOf({
            role: "director-or-commissioner",
            hasBuy: true,
            hasSell: true,
          }),
          []
        )
        assert.deepStrictEqual(
          yield* rowsOf({ holder: HolderKey.make("budi"), hasSell: true }),
          [`${OLD} Budi`]
        )
        assert.deepStrictEqual(
          yield* rowsOf({ holder: HolderKey.make("rina"), role: undefined }),
          [`${OLD} Rina`]
        )
      })
  )

  it.effect(
    "sums a kept row as unfiltered: a filter picks rows, never transactions",
    () =>
      Effect.gen(function* () {
        const page = yield* read(CHANGES, undefined, BBCA, { hasBuy: true })
        assert.deepInclude(page.rows[1], {
          holder: "Dana Fund",
          buys: 1,
          sells: 1,
        })
      })
  )

  it.effect(
    "pages 50 matching changes at a time, Older to the end and Newer back",
    () =>
      Effect.gen(function* () {
        // Every other change has a buy; the others none.
        const changes = many(130).map((change, index) =>
          index % 2 === 0
            ? {
                ...change,
                holders: [{ holder: "Buyer", transactions: [trade("buy")] }],
              }
            : change
        )
        const layer = world(changes)
        const at = (page?: PageKey) =>
          stockOwnershipChanges(BBCA, page, { hasBuy: true }).pipe(
            Effect.provide(layer)
          )
        const expected = changes
          .filter((_, index) => index % 2 === 0)
          .sort((a, b) =>
            a.publishedAt === b.publishedAt
              ? a.key < b.key
                ? 1
                : -1
              : a.publishedAt < b.publishedAt
                ? 1
                : -1
          )
          .map(({ key }) => key)
        assert.lengthOf(expected, 65)

        const first = yield* at()
        assert.deepStrictEqual(keys(first), expected.slice(0, 50))
        assert.isUndefined(first.newer)
        assert.deepStrictEqual(first.older, {
          older: keyOf(expected[49] ?? ""),
        })

        const second = yield* at(first.older)
        assert.deepStrictEqual(keys(second), expected.slice(50))
        assert.isUndefined(second.older)
        assert.deepStrictEqual(second.newer, {
          newer: keyOf(expected[50] ?? ""),
        })

        const back = yield* at(second.newer)
        assert.deepStrictEqual(keys(back), expected.slice(0, 50))
        assert.isUndefined(back.newer)
      })
  )
})

describe("the Insider tab's catch-up", () => {
  // The disclosure index's oldest ownership change, a day after the archive's
  // first: older disclosures are of another category, not categorized yet, or
  // an English version's.
  const OLDEST = "2023-07-04"
  const INDEXED: ReadonlyArray<SeededDisclosure> = [
    { day: "2026-11-10" },
    { day: OLDEST },
    { day: FIRST_DISCLOSURE_DAY, category: "register-report" },
    { day: FIRST_DISCLOSURE_DAY, category: null },
    { day: FIRST_DISCLOSURE_DAY, language: "en" },
  ]

  const catchUpOf = (
    reads: ReadonlyArray<SeededRead>,
    indexed: ReadonlyArray<SeededDisclosure> = INDEXED,
    code: StockCode = BBCA,
    filter: InsiderFilter = {}
  ) =>
    stockOwnershipChanges(code, undefined, filter).pipe(
      Effect.provide(world(many(3), reads, indexed)),
      Effect.map(({ catchUp }) => catchUp)
    )

  it.effect(
    "reads back to the oldest day the current parser version read, while an older ownership change is indexed",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* catchUpOf([
            { day: "2025-02-11" },
            // A failed read is read too.
            { day: "2024-03-05", outcome: "failed" },
            { day: "2026-11-10" },
            // Another version's reads are read again.
            { day: OLDEST, version: "rules/0+old/0" },
          ]),
          { caughtUp: false, readBack: WibDate.make("2024-03-05") }
        )
      })
  )

  it.effect(
    "is caught up once the current parser version read back to the oldest ownership change indexed, whatever the stock or filter",
    () =>
      Effect.gen(function* () {
        const reads = [{ day: "2025-02-11" }, { day: OLDEST }]
        assert.deepStrictEqual(yield* catchUpOf(reads), { caughtUp: true })
        // The reads run over every stock: one with none is caught up too.
        assert.deepStrictEqual(
          yield* catchUpOf(reads, INDEXED, StockCode.make("BBRI"), {
            role: "director-or-commissioner",
          }),
          { caughtUp: true }
        )
      })
  )

  it.effect("is still catching up, back to no day, before any read", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* catchUpOf([{ day: OLDEST, version: "old" }]),
        NOTHING_READ
      )
    })
  )

  it.effect("is caught up while no ownership change is indexed", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* catchUpOf(
          [],
          INDEXED.filter(({ category }) => category !== undefined)
        ),
        { caughtUp: true }
      )
    })
  )

  it.effect(
    "finds the oldest ownership change first in its category's index by day, with the planner's statistics or without",
    () =>
      Effect.gen(function* () {
        const layer = world(
          many(3),
          [],
          Array.from({ length: 2000 }, (_, index) => ({
            day: `2026-${String(1 + (index % 12)).padStart(2, "0")}-01`,
            category: index % 20 === 0 ? "ownership-change" : "press",
          }))
        )
        yield* stockOwnershipChanges(BBCA, undefined, {}).pipe(
          Effect.provide(layer)
        )
        const { database, statements } = layer.archive
        const oldest = statements.filter(({ sql }) => sql.includes("MIN(day)"))
        assert.lengthOf(oldest, 1)
        const plans = () =>
          oldest.flatMap(({ sql, params }) =>
            database
              .prepare(`EXPLAIN QUERY PLAN ${sql}`)
              .all(...(params as Array<string>))
              .map(({ detail }) => String(detail))
          )
        // MIN stops at the first entry.
        const plan = [
          "SEARCH disclosure_version USING COVERING INDEX disclosure_version_category_day (category=?)",
        ]
        assert.deepStrictEqual(plans(), plan)
        database.exec("ANALYZE")
        assert.deepStrictEqual(plans(), plan)
      })
  )
})
