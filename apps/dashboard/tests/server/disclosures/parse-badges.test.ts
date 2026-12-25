// The Disclosure list's parse badges and parsed rows (ticket
// apinrdw/kumora#1137): what HoldingsDb holds of a page's disclosures, read
// once a page, and a disclosure's rows read when it opens.
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Schema } from "effect"

import { DisclosureListSearch } from "@/lib/disclosure-list-search"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { disclosureList } from "@/server/disclosures/disclosure-list"
import { DisclosureKey, publishDateOf } from "@/server/disclosures/key"
import { parsedRows } from "@/server/disclosures/parsed-rows"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const NOW = DateTime.makeUnsafe("2026-11-26T03:00:00Z")

// The nth disclosure of 10 November 2026, a second apart from 08:00 WIB,
// the later the newer.
const nth = (n: number) =>
  `2026111008${String(Math.floor(n / 60)).padStart(2, "0")}${String(n % 60).padStart(2, "0")}-P/${n}`

interface Holder {
  readonly holder: string
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  readonly percentBefore: number | null
  readonly percentAfter: number | null
  readonly addsUp: boolean
  readonly transactions: ReadonlyArray<{
    readonly kind: "buy" | "sell" | "other"
    readonly ownership: "direct" | "indirect" | null
    readonly shares: number | null
    readonly price: number | null
    readonly date: string | null
    readonly purpose: string | null
  }>
}

interface Owner {
  readonly name: string
  readonly direct: boolean
  readonly route: string | null
  readonly percentage: string
}

const parseWorld = () => {
  const archive = memoryArchiveDb()
  const holdings = memoryHoldingsDb()
  const version = archive.database.prepare(
    "INSERT INTO disclosure_version (disclosure_key, language, day, " +
      "object_key, stored_at, stock_code, title, fields, category, " +
      "category_rules) VALUES (?, 'id', ?, 'x', 'y', 'BBCA', 'Title', " +
      "'read', ?, ?)"
  )
  // Disclosures of `category`, its Indonesian version alone.
  const seed = (category: string | null, ...keys: ReadonlyArray<string>) => {
    for (const key of keys)
      version.run(
        key,
        publishDateOf(key),
        category,
        category === null ? 0 : CATEGORY_RULES
      )
  }
  const setParsing = (category: string, parsing: boolean) =>
    archive.database
      .prepare(
        "INSERT OR REPLACE INTO parsed_category VALUES (?, ?, '2026-11-01')"
      )
      .run(category, parsing ? 1 : 0)

  const ownershipChange = (
    key: string,
    read: {
      readonly outcome: "parsed" | "failed"
      readonly message?: string
      readonly parserVersion?: string
      // The rows stored, whether of this read or an earlier one.
      readonly holders?: ReadonlyArray<Holder>
    }
  ) => {
    const day = publishDateOf(key)
    holdings.database
      .prepare(
        "INSERT INTO ownership_change_read (disclosure_key, day, stock_code, " +
          "outcome, message, parser_version, cost_ticks, read_at) " +
          "VALUES (?, ?, 'BBCA', ?, ?, ?, 0, '2026-11-11T00:00:00Z')"
      )
      .run(
        key,
        day,
        read.outcome,
        read.message ?? null,
        read.parserVersion ?? "rules/1"
      )
    if (read.holders === undefined) return
    holdings.database
      .prepare(
        "INSERT INTO ownership_change (disclosure_key, stock_code, day, " +
          "published_at, path, sha256, adds_up, parser_version, parsed_at) " +
          "VALUES (?, 'BBCA', ?, '2026-11-10T01:00:00Z', '/a.pdf', 'h', ?, " +
          "'rules/1', '2026-11-11T00:00:00Z')"
      )
      .run(key, day, read.holders.every((each) => each.addsUp) ? 1 : 0)
    read.holders.forEach((each, index) => {
      holdings.database
        .prepare(
          "INSERT INTO ownership_change_holder VALUES " +
            "(?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)"
        )
        .run(
          key,
          index + 1,
          each.holder,
          each.holder.toLowerCase(),
          each.sharesBefore,
          each.sharesAfter,
          each.percentBefore,
          each.percentAfter,
          each.addsUp ? 1 : 0
        )
      each.transactions.forEach((transaction, number) =>
        holdings.database
          .prepare(
            "INSERT INTO ownership_change_transaction VALUES " +
              "(?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .run(
            key,
            index + 1,
            number + 1,
            transaction.kind,
            transaction.ownership,
            transaction.shares,
            transaction.price,
            transaction.date,
            transaction.purpose
          )
      )
    })
  }

  const registerReport = (
    key: string,
    read: {
      readonly outcome: "parsed" | "early" | "other" | "failed"
      readonly period?: string
      readonly message?: string
      readonly owners?: ReadonlyArray<Owner>
    }
  ) => {
    const day = publishDateOf(key)
    holdings.database
      .prepare(
        "INSERT INTO register_report_read (disclosure_key, day, stock_code, " +
          "outcome, period, message, parser_version, read_at) " +
          "VALUES (?, ?, 'BBCA', ?, ?, ?, 1, '2026-11-11T00:00:00Z')"
      )
      .run(key, day, read.outcome, read.period ?? null, read.message ?? null)
    if (read.owners === undefined) return
    holdings.database
      .prepare(
        "INSERT INTO register_report (disclosure_key, stock_code, period, " +
          "day, published_at, path, sha256, parser_version, parsed_at) " +
          "VALUES (?, 'BBCA', ?, ?, '2026-11-10T01:00:00Z', '/r.pdf', 'h', " +
          "1, '2026-11-11T00:00:00Z')"
      )
      .run(key, read.period ?? "2026-10", day)
    read.owners.forEach((owner, index) =>
      holdings.database
        .prepare(
          "INSERT INTO register_report_owner VALUES " +
            "(?, ?, ?, ?, ?, ?, ?, NULL, 1)"
        )
        .run(
          key,
          index + 1,
          owner.name,
          owner.name.toLowerCase(),
          owner.direct ? 1 : 0,
          owner.route,
          owner.percentage
        )
    )
  }

  const layers = Layer.mergeAll(archive.layer, holdings.layer)
  const list = (search: typeof DisclosureListSearch.Encoded = {}) =>
    Schema.decodeUnknownEffect(DisclosureListSearch)(search).pipe(
      Effect.flatMap((decoded) => disclosureList(decoded, NOW)),
      Effect.provide(layers)
    )
  // Each listed disclosure's badge, by key.
  const badges = Effect.fnUntraced(function* () {
    const page = yield* list()
    return Object.fromEntries(
      page.rows.map(({ key, parse }) => [key, parse?.badge ?? null])
    )
  })
  const rowsOf = (key: string) =>
    parsedRows(Schema.decodeUnknownSync(DisclosureKey)(key)).pipe(
      Effect.provide(holdings.layer)
    )
  return {
    archive,
    holdings,
    seed,
    setParsing,
    ownershipChange,
    registerReport,
    list,
    badges,
    rowsOf,
  }
}

const HOLDER: Holder = {
  holder: "PT Induk",
  sharesBefore: 1000,
  sharesAfter: 1500,
  percentBefore: 10,
  percentAfter: 15,
  addsUp: true,
  transactions: [
    {
      kind: "buy",
      ownership: "direct",
      shares: 500,
      price: 9000,
      date: "2026-11-05",
      purpose: "Investasi",
    },
  ],
}

describe("a row's parse badge", () => {
  it.effect(
    "is each read's: parsed, not adding up, failed, no owner table, or none for a file that isn't a register report",
    () =>
      Effect.gen(function* () {
        const world = parseWorld()
        world.setParsing("ownership-change", true)
        world.seed("ownership-change", nth(1), nth(2), nth(3))
        world.seed("register-report", nth(4), nth(5), nth(6), nth(7))
        world.ownershipChange(nth(1), { outcome: "parsed", holders: [HOLDER] })
        world.ownershipChange(nth(2), {
          outcome: "parsed",
          holders: [HOLDER, { ...HOLDER, holder: "Budi", addsUp: false }],
        })
        world.ownershipChange(nth(3), {
          outcome: "failed",
          message: "No figures",
        })
        world.registerReport(nth(4), {
          outcome: "parsed",
          period: "2026-10",
          owners: [],
        })
        world.registerReport(nth(5), {
          outcome: "failed",
          period: "2026-10",
          message: "No owner table",
        })
        world.registerReport(nth(6), { outcome: "early", period: "2026-02" })
        world.registerReport(nth(7), { outcome: "other" })

        assert.deepStrictEqual(yield* world.badges(), {
          [nth(7)]: null,
          [nth(6)]: "no-owner-table",
          [nth(5)]: "failed",
          [nth(4)]: "parsed",
          [nth(3)]: "failed",
          [nth(2)]: "not-adding-up",
          [nth(1)]: "parsed",
        })
        // No badge, but the opened row still shows the run read it.
        const other = (yield* world.list()).rows.find(
          ({ key }) => key === nth(7)
        )
        assert.deepStrictEqual(
          other?.parse?.reads.map(({ outcome }) => outcome),
          ["other"]
        )
      })
  )

  it.effect("of a disclosure both runs read is the worse read's", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      world.seed("ownership-change", nth(1), nth(2), nth(3))
      world.ownershipChange(nth(1), { outcome: "parsed", holders: [HOLDER] })
      world.registerReport(nth(1), { outcome: "early", period: "2026-02" })
      world.ownershipChange(nth(2), {
        outcome: "parsed",
        holders: [{ ...HOLDER, addsUp: false }],
      })
      world.registerReport(nth(2), { outcome: "other" })
      world.ownershipChange(nth(3), { outcome: "failed", message: "x" })
      world.registerReport(nth(3), { outcome: "early", period: "2026-02" })

      assert.deepStrictEqual(yield* world.badges(), {
        [nth(3)]: "failed",
        [nth(2)]: "not-adding-up",
        [nth(1)]: "parsed",
      })
    })
  )

  it.effect(
    "is waiting only on a disclosure of a parsed category with no read",
    () =>
      Effect.gen(function* () {
        const world = parseWorld()
        // Register reports parse unless set off; ownership changes don't
        // until set on.
        world.seed("register-report", nth(1))
        world.seed("ownership-change", nth(2))
        world.seed("periodic-report", nth(3))
        world.seed(null, nth(4))
        world.seed("uncategorized", nth(5))

        assert.deepStrictEqual(yield* world.badges(), {
          [nth(5)]: null,
          [nth(4)]: null,
          [nth(3)]: null,
          [nth(2)]: null,
          [nth(1)]: "waiting",
        })

        world.setParsing("ownership-change", true)
        world.setParsing("register-report", false)

        assert.deepStrictEqual(yield* world.badges(), {
          [nth(5)]: null,
          [nth(4)]: null,
          [nth(3)]: null,
          [nth(2)]: "waiting",
          [nth(1)]: null,
        })
      })
  )

  it.effect("shows any read, whatever the category and whether it parses", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      world.setParsing("register-report", false)
      // A register report filed under another title, proven by its file.
      world.seed("periodic-report", nth(1))
      world.registerReport(nth(1), {
        outcome: "parsed",
        period: "2026-10",
        owners: [],
      })
      // Read while ownership changes parsed, since set off.
      world.seed("ownership-change", nth(2))
      world.ownershipChange(nth(2), {
        outcome: "parsed",
        holders: [HOLDER],
      })
      world.seed("register-report", nth(3))
      world.registerReport(nth(3), {
        outcome: "parsed",
        period: "2026-10",
        owners: [],
      })

      assert.deepStrictEqual(yield* world.badges(), {
        [nth(3)]: "parsed",
        [nth(2)]: "parsed",
        [nth(1)]: "parsed",
      })
    })
  )

  it.effect("carries each read's outcome, message and parser version", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      world.seed("ownership-change", nth(1))
      world.seed("register-report", nth(2), nth(3))
      world.ownershipChange(nth(1), {
        outcome: "failed",
        message: "No answer was the schema's",
        parserVersion: "grok-4.3/1",
      })
      world.registerReport(nth(2), {
        outcome: "failed",
        period: "2026-10",
        message: "No owner table",
      })
      world.registerReport(nth(3), { outcome: "early", period: "2026-02" })

      const page = yield* world.list()

      assert.deepStrictEqual(
        page.rows.map(({ parse }) => parse),
        [
          {
            badge: "no-owner-table",
            reads: [
              {
                category: "register-report",
                outcome: "early",
                addsUp: true,
                message: null,
                parserVersion: "1",
              },
            ],
          },
          {
            badge: "failed",
            reads: [
              {
                category: "register-report",
                outcome: "failed",
                addsUp: true,
                message: "No owner table",
                parserVersion: "1",
              },
            ],
          },
          {
            badge: "failed",
            reads: [
              {
                category: "ownership-change",
                outcome: "failed",
                addsUp: true,
                message: "No answer was the schema's",
                parserVersion: "grok-4.3/1",
              },
            ],
          },
        ]
      )
    })
  )

  it.effect("is read by one HoldingsDb query a page, whatever its rows", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      const keys = Array.from({ length: 60 }, (_, n) => nth(n))
      world.seed("ownership-change", ...keys)
      for (const key of keys)
        world.ownershipChange(key, { outcome: "parsed", holders: [HOLDER] })

      const page = yield* world.list()

      assert.strictEqual(page.rows.length, 50)
      assert.isTrue(page.rows.every(({ parse }) => parse?.badge === "parsed"))
      assert.strictEqual(world.holdings.batches, 1)
      assert.strictEqual(world.holdings.statements.length, 1)
    })
  )

  it.effect("reads no HoldingsDb for an empty page", () =>
    Effect.gen(function* () {
      const world = parseWorld()

      const page = yield* world.list()

      assert.strictEqual(page.rows.length, 0)
      assert.strictEqual(world.holdings.batches, 0)
    })
  )
})

describe("a parsed row, opened", () => {
  it.effect(
    "shows each holder before and after, with its transactions and why it doesn't add up",
    () =>
      Effect.gen(function* () {
        const world = parseWorld()
        const budi: Holder = {
          holder: "Budi",
          sharesBefore: null,
          sharesAfter: 200,
          percentBefore: null,
          percentAfter: 0.02,
          addsUp: false,
          transactions: [
            {
              kind: "sell",
              ownership: null,
              shares: null,
              price: null,
              date: null,
              purpose: null,
            },
            {
              kind: "other",
              ownership: "indirect",
              shares: 50,
              price: 120.5,
              date: "2026-11-16",
              purpose: "Hibah",
            },
          ],
        }
        world.ownershipChange(nth(1), {
          outcome: "parsed",
          holders: [HOLDER, budi],
        })

        const rows = yield* world.rowsOf(nth(1))

        assert.isNull(rows.registerReport)
        assert.deepStrictEqual(rows.ownershipChange, {
          holders: [
            { ...HOLDER, notAddingUp: null },
            {
              ...budi,
              notAddingUp:
                "A transaction is dated 2026-11-16, after the disclosure on 2026-11-10",
            },
          ],
        })
      })
  )

  it.effect("shows a register report's period and owners", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      const owners: ReadonlyArray<Owner> = [
        {
          name: "Budi Hartono",
          direct: false,
          route: "PT Induk",
          percentage: "54,94",
        },
        {
          name: "Siti",
          direct: true,
          route: null,
          percentage: "lihat catatan",
        },
      ]
      world.registerReport(nth(1), {
        outcome: "parsed",
        period: "2026-10",
        owners,
      })

      const rows = yield* world.rowsOf(nth(1))

      assert.isNull(rows.ownershipChange)
      assert.deepStrictEqual(rows.registerReport, {
        stockCode: "BBCA",
        period: "2026-10",
        owners,
      })
    })
  )

  it.effect("has no rows when its read stored none", () =>
    Effect.gen(function* () {
      const world = parseWorld()
      world.ownershipChange(nth(1), { outcome: "failed", message: "x" })

      const rows = yield* world.rowsOf(nth(1))

      assert.deepStrictEqual(rows, {
        ownershipChange: null,
        registerReport: null,
      })
      assert.strictEqual(world.holdings.batches, 1)
    })
  )
})
