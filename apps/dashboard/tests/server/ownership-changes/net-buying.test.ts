// Insider net buying at the Insider tab's read (spec apinrdw/kumora#1165,
// tickets #1167 and #1168): which transactions of a stock's ownership changes
// count, in which period and group, in what lots, of what value and % of the
// listed shares, and what is said to be left out.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey } from "@/domain/holdings"
import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"
import { DisclosureKey } from "@/server/disclosures/key"
import { insiderTab } from "@/server/ownership-changes/insider-tab"
import {
  NET_BUYING_ROWS,
  stockNetBuying,
} from "@/server/ownership-changes/net-buying"
import { OWNERSHIP_PARSER_VERSION } from "@/server/ownership-changes/version"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import {
  seedCorporateActions,
  type SeededCorporateAction,
} from "../corporate-actions/seed-corporate-actions.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const CYBR = StockCode.make("CYBR")
const TODAY = WibDate.make("2026-12-26")

type Transaction = readonly [
  kind: "buy" | "sell" | "other",
  shares: number | null,
  date: string | null,
  purpose?: string | null,
  // Rp100 unless given.
  price?: number | null,
]

interface Report {
  readonly holder?: string
  // The name in capitals unless given.
  readonly holderKey?: string
  readonly director?: 0 | 1 | null
  readonly before?: number | null
  readonly after?: number | null
  readonly addsUp?: boolean
  readonly transactions: ReadonlyArray<Transaction>
}

// An ownership change: published at noon WIB of `day`, titled an original
// unless `correction`, parsed at the current version unless `read` says
// otherwise, and indexed in ArchiveDb.
interface Change {
  readonly day: string
  readonly correction?: boolean
  readonly read?: "parsed" | "failed" | "waiting"
  readonly version?: string
  readonly stock?: string
  // None for one with no rows.
  readonly reports?: ReadonlyArray<Report>
}

// CYBR's closes and listed shares, by day and by month end.
interface ClosesAndListed {
  readonly closes?: Readonly<Record<string, number>>
  // Closes of days with no built-days row.
  readonly unbuilt?: Readonly<Record<string, number>>
  readonly listed?: Readonly<Record<string, number>>
}

const world = (
  changes: ReadonlyArray<Change>,
  actions: ReadonlyArray<Omit<SeededCorporateAction, "code">> = [],
  { closes = {}, unbuilt = {}, listed = {} }: ClosesAndListed = {}
) => {
  const holdings = memoryHoldingsDb()
  const archive = memoryArchiveDb()
  const totals = memoryBrokerTotalsDb()
  for (const [day, close] of Object.entries({ ...closes, ...unbuilt }))
    // Another stock's close must not stand in.
    for (const [code, at] of [
      ["CYBR", close],
      ["CYBS", close * 1_000],
    ] as const)
      totals.database
        .prepare("INSERT INTO candles VALUES (?, ?, 1, 1, 1, ?, 1, 1, 1)")
        .run(code, day, at)
  for (const day of Object.keys(closes))
    totals.database
      .prepare("INSERT INTO built_days VALUES (?, 1, 'x', 0)")
      .run(day)
  for (const [month, shares] of Object.entries(listed))
    holdings.database
      .prepare("INSERT INTO investor_type_stock_month VALUES (?, 'CYBR', ?, 1)")
      .run(month, shares)
  const run = (sql: string, ...params: ReadonlyArray<string | number | null>) =>
    holdings.database.prepare(sql).run(...params)
  seedCorporateActions(
    archive,
    actions.map((action) => ({ ...action, code: "CYBR" }))
  )
  holdings.database.exec("BEGIN")
  changes.forEach((change, index) => {
    const { day, stock = "CYBR" } = change
    const key = `${day.replaceAll("-", "")}120000-${String(index).padStart(5, "0")}`
    archive.database
      .prepare(
        "INSERT INTO disclosure_version (disclosure_key, language, day, " +
          "object_key, stored_at, title, stock_code, category) " +
          "VALUES (?, 'id', ?, 'x', 'y', ?, ?, 'ownership-change')"
      )
      .run(
        key,
        day,
        `Laporan Kepemilikan Saham${change.correction === true ? " (KOREKSI)" : ""}`,
        stock
      )
    const read = change.read ?? "parsed"
    if (read !== "waiting")
      run(
        "INSERT INTO ownership_change_read (disclosure_key, day, stock_code, " +
          "outcome, parser_version, cost_ticks, read_at) " +
          "VALUES (?, ?, ?, ?, ?, 0, 'x')",
        key,
        day,
        stock,
        read,
        change.version ?? OWNERSHIP_PARSER_VERSION
      )
    if (change.reports === undefined) return
    run(
      "INSERT INTO ownership_change VALUES (?, ?, ?, ?, '/a.pdf', 's', 1, 'v', 'x')",
      key,
      stock,
      day,
      `${day}T05:00:00.000Z`
    )
    change.reports.forEach((report, at) => {
      const holder = report.holder ?? "Budi Santoso"
      run(
        "INSERT INTO ownership_change_holder VALUES " +
          "(?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)",
        key,
        at + 1,
        holder,
        report.holderKey ?? holder.toUpperCase(),
        report.director === undefined ? 1 : report.director,
        report.before ?? null,
        report.after ?? null,
        Number(report.addsUp ?? true)
      )
      report.transactions.forEach(
        ([kind, shares, date, purpose = "Investasi", price = 100], number) =>
          run(
            "INSERT INTO ownership_change_transaction VALUES " +
              "(?, ?, ?, ?, 'direct', ?, ?, ?, ?)",
            key,
            at + 1,
            number + 1,
            kind,
            shares,
            price,
            date,
            purpose
          )
      )
    })
  })
  holdings.database.exec("COMMIT")
  return Object.assign(
    Layer.mergeAll(holdings.layer, archive.layer, totals.layer),
    { holdings, archive, totals }
  )
}

const netBuying = (
  changes: ReadonlyArray<Change>,
  actions?: ReadonlyArray<Omit<SeededCorporateAction, "code">>,
  filter: InsiderFilter = {},
  page?: PageKey,
  stored?: ClosesAndListed
) =>
  insiderTab(CYBR, page, filter, TODAY).pipe(
    Effect.provide(world(changes, actions, stored)),
    Effect.map((tab) => tab.netBuying)
  )

// A report of one holder with these transactions, on `day`.
const change = (
  day: string,
  report: Report,
  options: Omit<Change, "day" | "reports"> = {}
): Change => ({ day, reports: [report], ...options })

// [bought, sold] of each group's two periods, and what was left out.
const summary = (
  changes: ReadonlyArray<Change>,
  actions?: ReadonlyArray<Omit<SeededCorporateAction, "code">>
) =>
  Effect.map(netBuying(changes, actions), (net) => {
    const lots = (group: string) => {
      const row = net?.rows.find((each) => each.group === group)
      return [row?.threeMonths, row?.year].map((of) => [of?.bought, of?.sold])
    }
    return {
      directors: lots("directors"),
      others: lots("others"),
      leftOut: Object.fromEntries(
        (net?.leftOut ?? []).map(({ reason, reports }) => [reason, reports])
      ),
      unread: net?.unread,
    }
  })

const NONE = [
  [0, 0],
  [0, 0],
]

describe("insider net buying", () => {
  it.effect(
    "sums each group's lots bought and sold and its buyers and sellers, a holder with several reports once",
    () =>
      Effect.gen(function* () {
        const changes = [
          change("2026-12-01", {
            transactions: [
              ["buy", 100_000, "2026-11-30"],
              ["sell", 20_050, "2026-11-30"],
            ],
          }),
          change("2026-12-02", {
            transactions: [["buy", 50_000, "2026-12-01"]],
          }),
          change("2026-06-02", {
            holder: "Dewi Lestiani",
            transactions: [["buy", 1_000, "2026-06-01", null]],
          }),
          change("2026-12-03", {
            holder: "PT Induk",
            director: 0,
            transactions: [["sell", 300_000, "2026-12-01", "Divestasi"]],
          }),
          change("2026-12-03", {
            holder: "Entah",
            director: null,
            transactions: [["buy", 100, "2026-12-01"]],
          }),
          change(
            "2026-12-03",
            {
              holder: "Another Stock's",
              transactions: [["buy", 100, "2026-12-01"]],
            },
            { stock: "BBCA" }
          ),
        ]
        const net = yield* netBuying(changes, [], {}, undefined, {
          closes: { "2026-06-01": 100, "2026-12-01": 100 },
          listed: { "2026-11-30": 100_000_000 },
        })
        assert.deepStrictEqual(net, {
          rows: [
            {
              group: "directors",
              threeMonths: {
                bought: 1500,
                sold: 200.5,
                net: 1299.5,
                percent: 0.12995,
                value: 12_995_000,
                unvalued: 0,
                buyers: 1,
                sellers: 1,
              },
              year: {
                bought: 1510,
                sold: 200.5,
                net: 1309.5,
                percent: 0.13095,
                value: 13_095_000,
                unvalued: 0,
                buyers: 2,
                sellers: 1,
              },
            },
            {
              group: "others",
              threeMonths: {
                bought: 1,
                sold: 3000,
                net: -2999,
                percent: -0.2999,
                value: -29_990_000,
                unvalued: 0,
                buyers: 1,
                sellers: 1,
              },
              year: {
                bought: 1,
                sold: 3000,
                net: -2999,
                percent: -0.2999,
                value: -29_990_000,
                unvalued: 0,
                buyers: 1,
                sellers: 1,
              },
            },
          ],
          leftOut: [],
          unread: 0,
        })
      })
  )

  it.effect(
    "takes a period from the day after today's date 3 or 12 months back, to today",
    () =>
      Effect.gen(function* () {
        const on = (date: string) =>
          summary([
            change(date < "2026-01-01" ? "2026-01-05" : "2026-12-26", {
              transactions: [["buy", 100, date]],
            }),
          ])
        assert.deepStrictEqual((yield* on("2026-12-26")).directors, [
          [1, 0],
          [1, 0],
        ])
        assert.deepStrictEqual((yield* on("2026-09-27")).directors, [
          [1, 0],
          [1, 0],
        ])
        assert.deepStrictEqual((yield* on("2026-09-26")).directors, [
          [0, 0],
          [1, 0],
        ])
        assert.deepStrictEqual((yield* on("2025-12-27")).directors, [
          [0, 0],
          [1, 0],
        ])
        assert.deepStrictEqual((yield* on("2025-12-26")).directors, NONE)
      })
  )

  it.effect(
    "counts a transaction with no date, an unreal one or one after its report by the published day",
    () =>
      Effect.gen(function* () {
        for (const date of [null, "2026-06-31", "31 Juni", "2026-12-20"]) {
          const { directors, leftOut } = yield* summary([
            change("2026-12-10", {
              before: 0,
              after: 100,
              addsUp: date === null,
              transactions: [["buy", 100, date]],
            }),
          ])
          assert.deepStrictEqual(directors, [
            [1, 0],
            [1, 0],
          ])
          assert.deepStrictEqual(leftOut, {})
        }
        // By its published day too, it is before the period.
        assert.deepStrictEqual(
          (yield* summary([
            change("2026-09-26", { transactions: [["buy", 100, null]] }),
          ])).directors,
          [
            [0, 0],
            [1, 0],
          ]
        )
      })
  )

  it.effect(
    "counts no purpose of a group, no other transaction and no unstated shares, and says so by report",
    () =>
      Effect.gen(function* () {
        const { directors, leftOut } = yield* summary([
          change("2026-12-10", {
            transactions: [
              ["buy", 100, "2026-12-01", "PENEMPATAN REPO"],
              ["sell", 100, "2026-12-01", "Pencairan Repo"],
              ["buy", 700, "2026-12-01"],
              ["buy", 100, "2026-12-01", "Program MESOP"],
            ],
          }),
          change("2026-12-11", {
            transactions: [
              ["sell", 100, "2026-12-02", "Repo"],
              ["sell", 100, "2026-12-02", "Pinjam saham"],
              ["sell", 100, "2026-12-02", "Restrukturisasi"],
              ["buy", 100, "2026-12-02", "Tender offer"],
              ["other", 100, "2026-12-02", "Investasi"],
              ["buy", null, "2026-12-02"],
            ],
          }),
          change("2026-12-12", { transactions: [["buy", 0, "2026-12-03"]] }),
          // Out of the year: not said either.
          change("2025-12-10", {
            transactions: [["sell", 100, "2025-12-02", "Repo"]],
          }),
        ])
        assert.deepStrictEqual(directors, [
          [7, 0],
          [7, 0],
        ])
        assert.deepStrictEqual(leftOut, {
          repo: 2,
          "share-lending": 1,
          restructuring: 1,
          "pay-in-shares": 1,
          "share-offer": 1,
          "other-transaction": 1,
          unstated: 2,
        })
      })
  )

  it.effect(
    "counts a company marked a director under other holders, a securities company with no legal form too",
    () =>
      Effect.gen(function* () {
        for (const holder of [
          "PT Induk Jaya",
          "SAMUEL SEKURITAS INDONESIA",
          "Samuel Sekuritas",
          "UBS Securities",
        ])
          assert.deepInclude(
            yield* summary([
              change("2026-12-10", {
                holder,
                transactions: [["buy", 100, "2026-12-01"]],
              }),
            ]),
            {
              directors: NONE,
              others: [
                [1, 0],
                [1, 0],
              ],
            }
          )
        assert.deepInclude(
          yield* summary([
            change("2026-12-10", {
              holder: "Ir. Budi Santoso, S.E., M.M.",
              transactions: [["buy", 100, "2026-12-01"]],
            }),
          ]),
          { others: NONE }
        )
      })
  )
})

describe("a report that doesn't add up", () => {
  const WRONG: Report = {
    before: 100,
    after: 900,
    addsUp: false,
    transactions: [["buy", 300, "2026-12-01"]],
  }

  it.effect("is out when its shares don't, with no transaction too", () =>
    Effect.gen(function* () {
      const { directors, leftOut } = yield* summary([
        change("2026-12-10", WRONG),
        change("2026-12-11", { ...WRONG, transactions: [] }),
      ])
      assert.deepStrictEqual(directors, NONE)
      assert.deepStrictEqual(leftOut, { "not-adding-up": 2 })
    })
  )

  it.effect("still replaces an earlier one, and then neither counts", () =>
    Effect.gen(function* () {
      const { directors, leftOut } = yield* summary([
        change("2026-12-10", {
          before: 100,
          after: 400,
          transactions: [["buy", 300, "2026-12-01"]],
        }),
        change("2026-12-11", WRONG, { correction: true }),
      ])
      assert.deepStrictEqual(directors, NONE)
      assert.deepStrictEqual(leftOut, { "not-adding-up": 1, replaced: 1 })
    })
  )
})

describe("a replaced report", () => {
  const FIRST = change("2026-12-10", {
    before: 1_000,
    after: 1_600,
    transactions: [
      ["buy", 100, "2026-12-01"],
      ["buy", 200, "2026-12-02"],
      ["buy", 300, "2026-12-03"],
    ],
  })
  const NEXT = change("2026-12-11", {
    before: 1_600,
    after: 1_700,
    transactions: [["buy", 100, "2026-12-08"]],
  })
  // The lots bought in the last year, and the reports replaced.
  const counted = (changes: ReadonlyArray<Change>) =>
    Effect.map(summary(changes), ({ directors, leftOut }) => [
      directors[1]?.[0],
      leftOut.replaced ?? 0,
    ])

  it.effect(
    "is the one earlier report that shares the most transactions with a correction",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* counted([
            FIRST,
            NEXT,
            change(
              "2026-12-12",
              {
                before: 1_000,
                after: 1_800,
                transactions: [
                  ["buy", 100, "2026-12-01"],
                  ["buy", 200, "2026-12-02"],
                  // A slip of the first one's put right, and a transaction of
                  // the next one's.
                  ["buy", 400, "2026-12-03"],
                  ["buy", 100, "2026-12-08"],
                ],
              },
              { correction: true }
            ),
          ]),
          [9, 1]
        )
      })
  )

  it.effect(
    "is, for a correction that shares no transaction, the latest earlier one with its shares before or after",
    () =>
      Effect.gen(function* () {
        for (const [before, after] of [
          [1_600, 1_750],
          [1_550, 1_700],
        ])
          assert.deepStrictEqual(
            yield* counted([
              FIRST,
              NEXT,
              change(
                "2026-12-12",
                {
                  before: before ?? null,
                  after: after ?? null,
                  transactions: [["buy", 150, "2026-12-08"]],
                },
                { correction: true }
              ),
            ]),
            [7.5, 1]
          )
      })
  )

  it.effect(
    "is none for a correction that matches nothing, which counts on its own",
    () =>
      Effect.gen(function* () {
        const correction = change(
          "2026-12-12",
          {
            before: 5_000,
            after: 5_500,
            transactions: [["buy", 500, "2026-12-08"]],
          },
          { correction: true }
        )
        assert.deepStrictEqual(yield* counted([FIRST, correction]), [11, 0])
        // Nor one of another holder, or a later one.
        const own = FIRST.reports?.[0]
        assert.isDefined(own)
        assert.deepStrictEqual(
          yield* counted([
            { ...FIRST, correction: true },
            change(
              "2026-12-13",
              { ...own, holder: "Dewi Lestiani" },
              {
                correction: true,
              }
            ),
          ]),
          [12, 0]
        )
      })
  )

  it.effect(
    "is repeated by a report not marked as a correction with the same transactions, its holdings the same or not",
    () =>
      Effect.gen(function* () {
        const own = FIRST.reports?.[0]
        assert.isDefined(own)
        const reversed = [...own.transactions].reverse()
        for (const holdings of [
          {},
          { before: 2_000, after: 2_600 },
          { before: null, after: null },
        ])
          assert.deepStrictEqual(
            yield* counted([
              FIRST,
              change("2026-12-12", {
                ...own,
                ...holdings,
                transactions: reversed,
              }),
            ]),
            [6, 1]
          )
        // One transaction more, or less, is another report.
        assert.deepStrictEqual(
          yield* counted([
            FIRST,
            change("2026-12-12", {
              ...own,
              transactions: own.transactions.slice(1),
            }),
          ]),
          [11, 0]
        )
      })
  )

  it.effect("is none for reports that state no transaction", () =>
    Effect.gen(function* () {
      const bare = { before: 1_000, after: 1_000, transactions: [] }
      assert.deepStrictEqual(
        yield* counted([
          change("2026-12-10", bare),
          change("2026-12-11", bare),
        ]),
        [0, 0]
      )
    })
  )

  it.effect(
    "is not one the next carries on from with the same transactions, however many in a row",
    () =>
      Effect.gen(function* () {
        const step = (day: string, before: number) =>
          change(day, {
            before,
            after: before + 100,
            transactions: [["buy", 100, "2026-12-01"]],
          })
        const row = [
          step("2026-12-10", 1_000),
          step("2026-12-11", 1_100),
          step("2026-12-12", 1_200),
        ]
        assert.deepStrictEqual(yield* counted(row), [3, 0])
        // A repeat of the middle one replaces it, though it starts where the
        // first ends.
        assert.deepStrictEqual(
          yield* counted([...row, step("2026-12-13", 1_100)]),
          [3, 1]
        )
      })
  )

  it.effect(
    "is one a report not marked as a correction repeats with its holdings, though those end where they start",
    () =>
      Effect.gen(function* () {
        const trip = (day: string, held: number) =>
          change(day, {
            before: held,
            after: held,
            transactions: [
              ["buy", 10_000, "2026-12-01"],
              ["sell", 10_000, "2026-12-02"],
            ],
          })
        const first = trip("2026-12-10", 1_000)
        assert.deepStrictEqual(
          yield* counted([first, trip("2026-12-11", 1_000)]),
          [100, 1]
        )
        assert.deepStrictEqual(
          yield* counted([
            first,
            trip("2026-12-11", 1_000),
            trip("2026-12-12", 1_000),
          ]),
          [100, 2]
        )
      })
  )

  it.effect(
    "is replaced once by a chain of corrections, whichever of them each matches",
    () =>
      Effect.gen(function* () {
        const corrected = (day: string, third: number) =>
          change(
            day,
            {
              before: 1_000,
              after: 1_300 + third,
              transactions: [
                ["buy", 100, "2026-12-01"],
                ["buy", 200, "2026-12-02"],
                ["buy", third, "2026-12-03"],
              ],
            },
            { correction: true }
          )
        assert.deepStrictEqual(
          yield* counted([
            FIRST,
            corrected("2026-12-12", 400),
            // Back to the first's figures: it matches the first best, which
            // the correction before it stands for.
            corrected("2026-12-13", 300),
          ]),
          [6, 2]
        )
      })
  )

  it.effect(
    "is matched one to one between a disclosure's two reports of a holder and their correction's",
    () =>
      Effect.gen(function* () {
        const pair = (shares: number): ReadonlyArray<Report> => [
          { transactions: [["buy", 100, "2026-12-01"]] },
          {
            transactions: [
              ["buy", 100, "2026-12-01"],
              ["buy", shares, "2026-12-02"],
            ],
          },
        ]
        assert.deepStrictEqual(
          yield* counted([
            { day: "2026-12-10", reports: pair(200) },
            { day: "2026-12-11", correction: true, reports: pair(300) },
          ]),
          [5, 2]
        )
      })
  )

  it.effect(
    "is another for each report of a correction's disclosure, when two of them share most with the same one",
    () =>
      Effect.gen(function* () {
        const buys = (...shares: ReadonlyArray<number>): Report => ({
          transactions: shares.map((each) => ["buy", each, "2026-12-01"]),
        })
        assert.deepStrictEqual(
          yield* counted([
            { day: "2026-12-10", reports: [buys(100, 200), buys(100)] },
            {
              day: "2026-12-11",
              correction: true,
              reports: [buys(100, 200, 300), buys(100, 200, 400)],
            },
          ]),
          [13, 2]
        )
      })
  )

  it.effect(
    "goes to the report of a correction's disclosure that shares the most with it, whichever is listed first",
    () =>
      Effect.gen(function* () {
        const first = (before: number): Report => ({
          before,
          after: before + 10_000,
          transactions: [["buy", 10_000, "2026-11-30"]],
        })
        const second: Report = {
          before: 50_000,
          after: 80_000,
          transactions: [
            ["buy", 10_000, "2026-11-30"],
            ["buy", 20_000, "2026-11-29"],
          ],
        }
        const corrected = [first(1_000), second]
        for (const reports of [corrected, [...corrected].reverse()])
          assert.deepStrictEqual(
            yield* counted([
              { day: "2026-12-10", reports: [first(0), second] },
              { day: "2026-12-11", correction: true, reports },
            ]),
            [400, 2]
          )
      })
  )

  it.effect(
    "is matched before the period is applied: one from before the year takes its correction from another",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* counted([
            change("2025-12-20", {
              before: 1_000,
              after: 1_100,
              transactions: [["buy", 100, "2025-12-19"]],
            }),
            change("2025-12-29", {
              before: 1_000,
              after: 1_700,
              transactions: [["buy", 700, "2025-12-28"]],
            }),
            change(
              "2025-12-30",
              {
                before: 1_000,
                after: 1_100,
                transactions: [["buy", 100, "2025-12-19"]],
              },
              { correction: true }
            ),
          ]),
          [7, 0]
        )
      })
  )
})

describe("lots across a corporate action", () => {
  const around = [
    change("2026-05-20", {
      transactions: [
        ["buy", 1_000, "2026-05-12"],
        ["sell", 1_000, "2026-05-13"],
      ],
    }),
  ]
  const SPLIT = {
    kind: "split",
    exDate: "2026-05-13",
    oldShares: 1,
    newShares: 2,
    status: "applied",
    factor: 0.5,
  } as const

  it.effect(
    "are adjusted before a split's ex-date, and by each later one",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual((yield* summary(around, [SPLIT])).directors, [
          [0, 0],
          [20, 10],
        ])
        assert.deepStrictEqual(
          (yield* summary(around, [
            SPLIT,
            {
              kind: "reverse_split",
              exDate: "2026-08-03",
              oldShares: 4,
              newShares: 1,
              status: "applied",
              factor: 4,
            },
          ])).directors[1],
          [5, 2.5]
        )
      })
  )

  it.effect(
    "stay as filed for a rights issue, and a split held or still to come",
    () =>
      Effect.gen(function* () {
        for (const action of [
          {
            ...SPLIT,
            kind: "rights_issue",
            exercisePrice: 100,
          },
          { ...SPLIT, status: "held" },
          { ...SPLIT, exDate: "2026-12-28" },
        ] as const)
          assert.deepStrictEqual(
            (yield* summary(around, [action])).directors[1],
            [10, 10]
          )
      })
  )
})

describe("one holder's insider net buying", () => {
  const BUDI = HolderKey.make("BUDI SANTOSO")
  // Budi spelled two ways, a director in one report alone, and Dewi.
  const CHANGES = [
    change("2026-06-02", {
      holder: "BUDI SANTOSO",
      director: 0,
      transactions: [["sell", 20_000, "2026-06-01"]],
    }),
    change("2026-12-02", {
      transactions: [
        ["buy", 100_000, "2026-12-01"],
        ["buy", 500_000, "2026-12-01", "Repo"],
      ],
    }),
    change("2026-12-03", {
      holder: "Dewi Lestiani",
      transactions: [
        ["buy", 300_000, "2026-12-01"],
        ["sell", 100, "2026-12-01", "Repo"],
        ["other", 100, "2026-12-01"],
      ],
    }),
    { day: "2026-12-11", read: "waiting" },
  ] as const
  const tab = (
    changes: ReadonlyArray<Change>,
    filter: InsiderFilter,
    page?: PageKey
  ) =>
    insiderTab(CYBR, page, filter, TODAY).pipe(Effect.provide(world(changes)))

  it.effect(
    "is one row of its own trades and left-out reports, however spelled or marked, and the stock's unread count",
    () =>
      Effect.gen(function* () {
        const { netBuying: net } = yield* tab(CHANGES, { holder: BUDI })
        assert.deepStrictEqual(net, {
          rows: [
            {
              group: "holder",
              threeMonths: {
                bought: 1000,
                sold: 0,
                net: 1000,
                percent: null,
                value: null,
                unvalued: 1,
                buyers: 1,
                sellers: 0,
              },
              year: {
                bought: 1000,
                sold: 200,
                net: 800,
                percent: null,
                value: null,
                unvalued: 2,
                buyers: 1,
                sellers: 1,
              },
            },
          ],
          leftOut: [{ reason: "repo", reports: 1 }],
          unread: 1,
        })
      })
  )

  it.effect("counts a report the holder refiled once", () =>
    Effect.gen(function* () {
      const refiled = {
        before: 0,
        after: 100,
        transactions: [["buy", 100, "2026-12-01"]],
      } as const
      const { netBuying: net } = yield* tab(
        [
          change("2026-12-02", refiled),
          change("2026-12-03", { ...refiled, holder: "BUDI SANTOSO" }),
        ],
        { holder: BUDI }
      )
      assert.strictEqual(net?.rows[0]?.year.bought, 1)
      assert.deepStrictEqual(net?.leftOut, [{ reason: "replaced", reports: 1 }])
    })
  )

  it.effect(
    "names the holder as its newest report does, on every page and whatever the other filters keep",
    () =>
      Effect.gen(function* () {
        const older = { older: DisclosureKey.make("20261202120000-00001") }
        for (const [filter, page, listed] of [
          [{}, undefined, ["Budi Santoso", "BUDI SANTOSO"]],
          [{}, older, ["BUDI SANTOSO"]],
          [{ role: "director-or-commissioner", hasSell: true }, undefined, []],
        ] as ReadonlyArray<
          [InsiderFilter, PageKey | undefined, ReadonlyArray<string>]
        >) {
          const read = yield* tab(CHANGES, { ...filter, holder: BUDI }, page)
          assert.deepStrictEqual(
            read.changes.rows.map(({ holder }) => holder),
            listed
          )
          assert.strictEqual(read.holder, "Budi Santoso")
          assert.strictEqual(read.netBuying?.rows[0]?.year.net, 800)
        }
        assert.isUndefined((yield* tab(CHANGES, {})).holder)
      })
  )

  it.effect(
    "names by its key, with nothing counted, a holder with reports of another stock alone",
    () =>
      Effect.gen(function* () {
        const { holder, netBuying: net } = yield* tab(
          [
            ...CHANGES,
            change(
              "2026-12-03",
              {
                holder: "Agus",
                transactions: [["buy", 100, "2026-12-01"]],
              },
              { stock: "BBCA" }
            ),
          ],
          { holder: HolderKey.make("AGUS") }
        )
        assert.strictEqual(holder, "AGUS")
        assert.strictEqual(net?.rows.length, 1)
        assert.strictEqual(net?.rows[0]?.year.bought, 0)
        assert.deepStrictEqual(net?.leftOut, [])
        assert.strictEqual(net?.unread, 1)
      })
  )
})

describe("what net buying's read covers", () => {
  const READ = change("2026-12-10", {
    transactions: [["buy", 100, "2026-12-01"]],
  })

  it.effect(
    "counts the stock's ownership changes of the last year the current version hasn't parsed, waiting, failed or another version's",
    () =>
      Effect.gen(function* () {
        const { unread } = yield* summary([
          READ,
          { day: "2026-12-11", read: "waiting" },
          { day: "2026-12-11", read: "failed" },
          { ...READ, version: "rules/0+old/0" },
          { day: "2025-12-27", read: "waiting" },
          { day: "2025-12-26", read: "waiting" },
          { day: "2026-12-11", read: "waiting", stock: "BBCA" },
        ])
        assert.strictEqual(unread, 4)
      })
  )

  it.effect(
    "counts every change not read, more than the rows read too",
    () =>
      Effect.gen(function* () {
        const { unread } = yield* summary([
          READ,
          ...Array.from({ length: NET_BUYING_ROWS + 1 }, () => ({
            day: "2026-12-11",
            read: "waiting" as const,
          })),
        ])
        assert.strictEqual(unread, NET_BUYING_ROWS + 1)
      }),
    { timeout: 30_000 }
  )

  // The attachments' readers bound no text, and a key has 1 to 256
  // characters. Cut, a purpose could lose the words that keep it out.
  const BUY = ["buy", 10_000, "2026-12-01"] as const
  it.effect.each([
    [
      "a holder's key longer than a published name",
      { holderKey: "BUDI ".repeat(100), transactions: [BUY] },
    ],
    [
      "a holder's name with no word its key keeps",
      { holderKey: "", transactions: [BUY] },
    ],
    [
      "a holder's name longer than a published one",
      { holder: "SE ".repeat(100), holderKey: "BUDI", transactions: [BUY] },
    ],
    [
      "a date longer than any text of one",
      { transactions: [["buy", 10_000, "1 Desember 2026 ".repeat(20)]] },
    ],
    [
      "a purpose that says repo past its first 1,000 characters",
      { transactions: [[...BUY, `${"Investasi ".repeat(100)}repo`]] },
    ],
  ] satisfies ReadonlyArray<readonly [string, Report]>)(
    "leaves a change with %s unread, and counts the rest",
    ([, report]) =>
      Effect.gen(function* () {
        const net = yield* stockNetBuying(CYBR, TODAY).pipe(
          Effect.provide(
            world([
              { day: "2026-12-02", reports: [{ transactions: [BUY] }] },
              {
                day: "2026-12-03",
                reports: [{ transactions: [BUY] }, report],
              },
            ])
          )
        )
        const { rows, unread } = net?.figures ?? {}
        assert.strictEqual(
          rows?.find(({ group }) => group === "directors")?.year.bought,
          100
        )
        assert.strictEqual(unread, 1)
      })
  )

  it.effect("is nothing while no report of the stock is read", () =>
    Effect.gen(function* () {
      assert.isUndefined(
        yield* netBuying([
          { day: "2026-12-11", read: "waiting" },
          { ...READ, stock: "BBCA" },
        ])
      )
    })
  )

  // The list shows its row, which net buying must not pass over in silence.
  it.effect.each([
    ["of the last year", "2026-12-10", 1],
    ["older than that", "2024-12-10", 0],
  ] as const)(
    "is there when it can't read the only change parsed, one %s",
    ([, day, unread]) =>
      Effect.gen(function* () {
        const transactions = [
          ["buy", 10_000, day, "Investasi ".repeat(101)],
        ] as const
        const net = yield* netBuying([change(day, { transactions })])
        assert.strictEqual(net?.unread, unread)
        assert.deepStrictEqual(
          net?.rows.map(({ year }) => year.bought),
          [0, 0]
        )
      })
  )

  it.effect("is the same whatever the list's filters and page", () =>
    Effect.gen(function* () {
      const changes = Array.from({ length: 60 }, (_, index) =>
        change("2026-12-10", {
          holder: `Holder ${index}`,
          director: index % 2 === 0 ? 1 : 0,
          transactions: [[index % 3 === 0 ? "sell" : "buy", 100, "2026-12-01"]],
        })
      )
      const all = yield* netBuying(changes)
      assert.strictEqual(all?.rows[0]?.year.buyers, 20)
      for (const [filter, page] of [
        [{ role: "director-or-commissioner" }],
        [{ hasBuy: true }],
        [{ hasSell: true }],
        [{}, { older: DisclosureKey.make("20261210120000-00010") }],
      ] as ReadonlyArray<[InsiderFilter, PageKey?]>)
        assert.deepStrictEqual(yield* netBuying(changes, [], filter, page), all)
    })
  )

  it.effect(
    "reads each database by its keys and the stock's own indexes, no table whole",
    () =>
      Effect.gen(function* () {
        const layer = world([READ])
        yield* insiderTab(
          CYBR,
          undefined,
          { holder: HolderKey.make("BUDI SANTOSO") },
          TODAY
        ).pipe(Effect.provide(layer))
        for (const { database, statements } of [
          layer.holdings,
          layer.archive,
          layer.totals,
        ])
          for (const { sql, params } of statements)
            for (const { detail } of database
              .prepare(`EXPLAIN QUERY PLAN ${sql}`)
              .all(...(params as Array<string>)))
              assert.notMatch(
                String(detail),
                // Not the subqueries', nor every stock's reads of a version.
                // The built days are read whole, a row a day.
                /^SCAN (?!json_each|page|sized|built_days|CONSTANT ROW|\()|by_version \(parser_version=\? AND/
              )
      })
  )
})

describe("the net value", () => {
  const SPLIT = {
    kind: "split",
    exDate: "2026-05-13",
    oldShares: 1,
    newShares: 25,
    status: "applied",
    factor: 0.04,
  } as const

  // [net value, trades with none] of the directors' last year, each
  // transaction in one report.
  const value = (
    transactions: ReadonlyArray<Transaction>,
    stored: ClosesAndListed,
    actions: ReadonlyArray<Omit<SeededCorporateAction, "code">> = []
  ) =>
    Effect.map(
      netBuying(
        [change("2026-12-20", { transactions })],
        actions,
        {},
        undefined,
        stored
      ),
      (net) => {
        const year = net?.rows[0]?.year
        return [year?.value, year?.unvalued]
      }
    )

  const trade = (
    price: number | null,
    date = "2026-12-01",
    shares = 1_000
  ): Transaction => ["buy", shares, date, "Investasi", price]
  const closes = { "2026-12-01": 200 }

  it.effect(
    "is the shares by the price as filed, within 10 times of the close either way",
    () =>
      Effect.gen(function* () {
        for (const [price, expected] of [
          [200, 200_000],
          [20, 20_000],
          [2_000, 2_000_000],
          [182.5, 182_500],
        ] as const)
          assert.deepStrictEqual(yield* value([trade(price)], { closes }), [
            expected,
            0,
          ])
        // Bought less sold.
        assert.deepStrictEqual(
          yield* value(
            [trade(200), ["sell", 3_000, "2026-12-01", "Divestasi", 210]],
            { closes }
          ),
          [-430_000, 0]
        )
      })
  )

  it.effect(
    "takes a price that is the trade's total, by its price a share, as the total",
    () =>
      Effect.gen(function* () {
        for (const total of [205_000, 20_000, 2_000_000])
          assert.deepStrictEqual(yield* value([trade(total)], { closes }), [
            total,
            0,
          ])
      })
  )

  it.effect(
    "leaves out a price out of range either way, zero or not stated, and says of how many trades, their lots counted",
    () =>
      Effect.gen(function* () {
        for (const price of [19, 2_001, 19_999, 2_000_001, 0, null]) {
          assert.deepStrictEqual(
            yield* value([trade(price), trade(200)], { closes }),
            [200_000, 1],
            String(price)
          )
          // With no trade that has one, there is no value at all, not Rp0.
          assert.deepStrictEqual(
            yield* value([trade(price), trade(price)], { closes }),
            [null, 2]
          )
        }
        const net = yield* netBuying(
          [change("2026-12-20", { transactions: [trade(0)] })],
          [],
          {},
          undefined,
          { closes }
        )
        assert.strictEqual(net?.rows[0]?.year.bought, 10)
        // Of a cell with no trade, it is nothing.
        assert.deepInclude(net?.rows[1]?.year, { value: 0, unvalued: 0 })
      })
  )

  it.effect(
    "compares with the nearest built day's close within 30 days, before or after, the earlier of two as near",
    () =>
      Effect.gen(function* () {
        const on = (stored: ClosesAndListed) =>
          value([trade(200, "2026-10-31")], stored)
        const near: ReadonlyArray<ClosesAndListed> = [
          { closes: { "2026-10-01": 200 } },
          { closes: { "2026-11-30": 200 } },
          // Rp200 fits none of the closes further away.
          { closes: { "2026-10-28": 200, "2026-11-04": 9_000 } },
          { closes: { "2026-10-27": 9_000, "2026-11-03": 200 } },
          { closes: { "2026-10-29": 200, "2026-11-02": 9_000 } },
          {
            closes: { "2026-10-20": 200 },
            unbuilt: { "2026-10-31": 9_000, "2026-11-01": 9_000 },
          },
        ]
        for (const stored of near)
          assert.deepStrictEqual(yield* on(stored), [200_000, 0])
        const none: ReadonlyArray<ClosesAndListed> = [
          {},
          { closes: { "2026-09-30": 200 } },
          { closes: { "2026-12-01": 200 } },
          { unbuilt: { "2026-10-31": 200 } },
        ]
        for (const stored of none)
          assert.deepStrictEqual(yield* on(stored), [null, 1])
      })
  )

  it.effect(
    "compares with a close on the trade's own side of a split, nearer ones across it or not, and stays as filed",
    () =>
      Effect.gen(function* () {
        const stored = {
          closes: {
            "2026-04-20": 5_000,
            "2026-05-13": 200,
            "2026-06-05": 200,
          },
        }
        assert.deepStrictEqual(
          yield* value([trade(5_000, "2026-05-12")], stored, [SPLIT]),
          [5_000_000, 0]
        )
        assert.deepStrictEqual(
          yield* value([trade(200, "2026-05-13")], stored, [SPLIT]),
          [200_000, 0]
        )
        // Nor one of the other side alone.
        assert.deepStrictEqual(
          yield* value(
            [trade(5_000, "2026-05-12")],
            { closes: { "2026-05-13": 5_000 } },
            [SPLIT]
          ),
          [null, 1]
        )
        assert.deepStrictEqual(
          yield* value(
            [trade(200, "2026-05-13")],
            { closes: { "2026-05-12": 200 } },
            [SPLIT]
          ),
          [null, 1]
        )
      })
  )

  it.effect("reads closes only for the days its trades need", () =>
    Effect.gen(function* () {
      const layer = world(
        [
          change("2026-12-20", {
            transactions: [
              trade(200),
              trade(210),
              trade(0, "2026-12-02"),
              ["buy", 100, "2026-12-03", "Repo", 200],
              ["other", 100, "2026-12-04", "Investasi", 200],
              trade(200, "2025-12-01"),
            ],
          }),
        ],
        [],
        { closes }
      )
      yield* insiderTab(CYBR, undefined, {}, TODAY).pipe(Effect.provide(layer))
      const statements = layer.totals.statements.filter(({ sql }) =>
        sql.includes("candles")
      )
      assert.lengthOf(statements, 1)
      assert.deepStrictEqual(
        (
          JSON.parse(String(statements[0]?.params[1])) as Array<Array<string>>
        ).map(([day]) => day),
        ["2026-12-01"]
      )
    })
  )
})

describe("the % of listed shares", () => {
  const percent = (
    listed: Readonly<Record<string, number>>,
    actions: ReadonlyArray<Omit<SeededCorporateAction, "code">> = []
  ) =>
    Effect.map(
      netBuying(
        [
          change("2026-12-10", {
            transactions: [["sell", 5_000, "2026-12-01"]],
          }),
        ],
        actions,
        {},
        undefined,
        { listed }
      ),
      (net) => net?.rows[0]?.year.percent
    )

  it.effect("is over the newest month's, and none when no month has any", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* percent({ "2026-10-30": 1_000_000, "2026-11-30": 2_000_000 }),
        -0.25
      )
      assert.isNull(yield* percent({}))
      assert.isNull(yield* percent({ "2026-11-30": 0 }))
    })
  )

  it.effect("adjusts them for a split since the month, not one before", () =>
    Effect.gen(function* () {
      const split = (exDate: string) =>
        ({
          kind: "split",
          exDate,
          oldShares: 1,
          newShares: 2,
          status: "applied",
          factor: 0.5,
        }) as const
      const listed = { "2026-10-30": 1_000_000 }
      assert.strictEqual(yield* percent(listed), -0.5)
      assert.strictEqual(yield* percent(listed, [split("2026-11-02")]), -0.25)
      assert.strictEqual(yield* percent(listed, [split("2026-10-30")]), -0.5)
    })
  )
})

describe("what net buying counted of each row of the list", () => {
  const rowsOf = (
    changes: ReadonlyArray<Change>,
    filter: InsiderFilter = {},
    page?: PageKey
  ) =>
    insiderTab(CYBR, page, filter, TODAY).pipe(
      Effect.provide(world(changes)),
      Effect.map((tab) =>
        tab.changes.rows
          .flatMap((row) => (row.kind === "filed" ? [row] : []))
          .map(({ day, holder, counting }) => ({
            day: String(day),
            holder,
            counting,
          }))
      )
    )
  // The rows' answers, newest first.
  const countings = (changes: ReadonlyArray<Change>) =>
    Effect.map(rowsOf(changes), (rows) => rows.map((row) => row.counting))
  const whole = (counted: number) => ({
    reasons: [],
    counted,
    replacedOn: undefined,
  })

  it.effect(
    "is each reason once, and how many of its transactions count, for a row of any age",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* countings([
            change("2024-02-10", {
              transactions: [["buy", 100, "2024-02-09", "Repo"]],
            }),
            change("2026-12-09", {
              transactions: [["buy", 300, "2026-12-01"]],
            }),
            change("2026-12-10", {
              transactions: [
                ["buy", 100, "2026-12-01", "Repo"],
                ["sell", 100, "2026-12-01", "Repo"],
                ["buy", 200, "2026-12-01"],
                ["other", 100, "2026-12-01"],
              ],
            }),
          ]),
          [
            {
              reasons: ["repo", "other-transaction"],
              counted: 1,
              replacedOn: undefined,
            },
            whole(1),
            { reasons: ["repo"], counted: 0, replacedOn: undefined },
          ]
        )
      })
  )

  it.effect(
    "names the day of the report that replaced it, on another page of the list or hidden by a filter",
    () =>
      Effect.gen(function* () {
        const own: Report = {
          before: 1_000,
          after: 1_300,
          transactions: [["buy", 300, "2026-11-01"]],
        }
        const changes = [
          change("2026-11-02", own),
          ...Array.from({ length: 50 }, (_, index) =>
            change("2026-11-20", {
              holder: `Holder ${index}`,
              transactions: [["buy", 100, "2026-11-19"]],
            })
          ),
          change(
            "2026-12-03",
            { ...own, transactions: [["sell", 300, "2026-11-01"]] },
            { correction: true }
          ),
        ]
        const replaced = {
          day: "2026-11-02",
          holder: "Budi Santoso",
          counting: {
            reasons: ["replaced" as const],
            counted: 0,
            replacedOn: WibDate.make("2026-12-03"),
          },
        }
        const older = yield* rowsOf(
          changes,
          {},
          { older: DisclosureKey.make("20261120120000-00001") }
        )
        assert.deepStrictEqual(older, [replaced])
        const buys = yield* rowsOf(changes, {
          hasBuy: true,
          holder: HolderKey.make("BUDI SANTOSO"),
        })
        assert.deepStrictEqual(buys, [replaced])
      })
  )

  it.effect(
    "is each holder's of a change apart, and tells a wrong date, which counts, from wrong shares",
    () =>
      Effect.gen(function* () {
        const wrong = { before: 0, after: 100, addsUp: false }
        assert.deepStrictEqual(
          yield* countings([
            {
              day: "2026-12-10",
              reports: [
                {
                  ...wrong,
                  holder: "Wrong date",
                  transactions: [["buy", 100, "2026-12-31"]],
                },
                {
                  ...wrong,
                  holder: "Wrong shares",
                  transactions: [["buy", 900, "2026-12-01"]],
                },
              ],
            },
          ]),
          [
            whole(1),
            { reasons: ["not-adding-up"], counted: 0, replacedOn: undefined },
          ]
        )
      })
  )
})
