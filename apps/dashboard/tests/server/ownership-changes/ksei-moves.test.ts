// The Insider tab's filed rows and KSEI's record at the page's read (spec
// apinrdw/kumora#1171): which KSEI moves an ownership change's report accounts
// for, the day its KSEI link opens and the brokers it names (ticket #1172),
// and every other move as a row of its own, in one list (ticket #1173), with
// the role its holder's newest report states (ticket #1174).
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey } from "@/domain/holdings"
import {
  type InsiderFilter,
  KseiMoveKey,
  type PageKey,
} from "@/domain/ownership-changes"
import { DisclosureKey } from "@/server/disclosures/key"
import { holderKey } from "@/server/holdings/holder-key"
import { INFERRED_BROKER_VERSION } from "@/server/inferred-brokers/version"
import { insiderTab } from "@/server/ownership-changes/insider-tab"
import { FILED_ROWS, KSEI_LINES } from "@/server/ownership-changes/ksei-moves"
import {
  type InsiderRow,
  stockOwnershipChanges,
} from "@/server/ownership-changes/stock-page"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const BSML = StockCode.make("BSML")

type Transaction = readonly [
  kind: "buy" | "sell" | "other",
  shares: number | null,
  date: string | null,
]

// A report of one holder in an ownership change of its own, published at noon
// WIB of `day`. `director` is whether it calls the holder a director or
// commissioner, null where it doesn't say, and false unless stated.
interface Report {
  readonly day?: string
  readonly holder?: string
  readonly stock?: string
  readonly before?: number | null
  readonly after?: number | null
  readonly correction?: boolean
  readonly director?: boolean | null
  readonly transactions: ReadonlyArray<Transaction>
  // The broker inferred for each of them; matched against an older build of
  // its day where `stale`.
  readonly inferred?: { readonly broker: string; readonly stale?: boolean }
}

// A day's line of a holder in KSEI's record, as the above-5% parse run
// derives it. `stake` is its % × 100 before and after, null off the list, and
// `held` its shares that day.
interface Move {
  readonly day: string
  readonly holder?: string
  // The name its identity was first listed under, when renamed since.
  readonly firstListedAs?: string
  // Which of its key's identities it is, the first unless stated.
  readonly identity?: number
  readonly stock?: string
  readonly move?: "new" | "up" | "down" | "transfer" | "off list"
  readonly change: number
  readonly stake?: readonly [before: number | null, now: number | null]
  readonly held?: number
  // The parsed day before, whose record then has its holding of that day, and
  // its name on it, when renamed since.
  readonly against?: string
  readonly renamedFrom?: string
  readonly through?: ReadonlyArray<string>
}

const world = (reports: ReadonlyArray<Report>, moves: ReadonlyArray<Move>) => {
  const holdings = memoryHoldingsDb()
  const archive = memoryArchiveDb()
  const totals = memoryBrokerTotalsDb()
  const run = (sql: string, ...params: ReadonlyArray<string | number | null>) =>
    holdings.database.prepare(sql).run(...params)
  const keyOf = (name: string) => Effect.runSync(holderKey(name))
  reports.forEach((report, index) => {
    const day = report.day ?? "2026-11-12"
    const key = `${day.replaceAll("-", "")}120000-${String(index).padStart(5, "0")}`
    const holder = report.holder ?? "BUDI SANTOSO"
    archive.database
      .prepare(
        "INSERT INTO disclosure_version (disclosure_key, language, day, " +
          "object_key, stored_at, title) VALUES (?, 'id', ?, 'x', 'y', ?)"
      )
      .run(
        key,
        day,
        `Laporan Kepemilikan Saham${report.correction === true ? " (KOREKSI)" : ""}`
      )
    run(
      "INSERT INTO ownership_change VALUES (?, ?, ?, ?, '/a.pdf', 's', 1, 'v', 'x')",
      key,
      report.stock ?? "BSML",
      day,
      `${day}T05:00:00.000Z`
    )
    run(
      "INSERT INTO ownership_change_holder VALUES (?, 1, ?, ?, ?, ?, ?, NULL, NULL, 1)",
      key,
      holder,
      keyOf(holder),
      report.director === null ? null : Number(report.director ?? false),
      report.before ?? null,
      report.after ?? null
    )
    report.transactions.forEach(([kind, shares, date], number) => {
      run(
        "INSERT INTO ownership_change_transaction VALUES (?, 1, ?, ?, 'direct', ?, 100, ?, NULL)",
        key,
        number + 1,
        kind,
        shares,
        date
      )
      if (report.inferred === undefined) return
      totals.database
        .prepare("INSERT OR IGNORE INTO built_days VALUES (?, 1, 'built', 0)")
        .run(date)
      run(
        "INSERT INTO inferred_broker_match (disclosure_key, holder_number, " +
          "kind, day, outcome, broker, fit, matched_day, broker_lots, " +
          "parsed_at, built_at, rule_version) " +
          "VALUES (?, 1, ?, ?, 'named', ?, 'exact', ?, 1, 'x', ?, ?)",
        key,
        kind,
        date,
        report.inferred.broker,
        date,
        report.inferred.stale === true ? "before" : "built",
        INFERRED_BROKER_VERSION
      )
    })
  })
  moves.forEach((move, index) => {
    const holder = move.holder ?? "BUDI SANTOSO"
    const stock = move.stock ?? "BSML"
    const kind = move.move ?? (move.change < 0 ? "down" : "up")
    const [before, now] =
      move.stake ??
      (kind === "new"
        ? [null, 600]
        : kind === "off list"
          ? [600, null]
          : [600, 650])
    run(
      "INSERT INTO above_5_move (data_date, stock_code, holder, issuer_name, " +
        "name, aliases, move, through, share_change, stake_before, " +
        "stake_now, trend, renamed_from) " +
        "VALUES (?, ?, ?, 'Issuer', ?, '[]', ?, ?, ?, ?, ?, '[]', ?)",
      move.day,
      stock,
      `${keyOf(move.firstListedAs ?? holder)}#${move.identity ?? 1}`,
      holder,
      kind,
      JSON.stringify(move.through ?? ["MANDIRI SEKURITAS"]),
      move.change,
      before,
      now,
      move.renamedFrom ?? null
    )
    const block = (day: string, name: string, shares: number, stake: number) =>
      run(
        "INSERT INTO above_5_holder VALUES (?, ?, ?, 'Issuer', ?, ?, ?, ?)",
        day,
        stock,
        index + 1,
        name,
        keyOf(name),
        shares,
        stake
      )
    const held = move.held ?? 10_000_000
    if (now !== null) block(move.day, holder, held, now)
    if (move.against !== undefined && before !== null) {
      const name = move.renamedFrom ?? holder
      block(move.against, name, held - move.change, before)
      run(
        "INSERT OR IGNORE INTO above_5_move_day VALUES (?, ?, 'x')",
        move.day,
        move.against
      )
    }
  })
  return Layer.mergeAll(holdings.layer, archive.layer, totals.layer)
}

// Each row's KSEI day and brokers, newest published first; undefined where
// KSEI's record has no move the row accounts for.
const matched = (reports: ReadonlyArray<Report>, moves: ReadonlyArray<Move>) =>
  stockOwnershipChanges(BSML, undefined, {}).pipe(
    Effect.provide(world(reports, moves)),
    Effect.map(({ rows }) =>
      rows
        .filter(({ kind }) => kind === "filed")
        .map(({ ksei }) => ksei && [ksei.day, ...ksei.brokers].join(" "))
    )
  )

// Bought on Thursday 5 November 2026.
const BOUGHT: Report = { transactions: [["buy", 1_000, "2026-11-05"]] }

describe("a filed row KSEI's record agrees with", () => {
  it.effect(
    "names the day and brokers of a move of one transaction day's buys less sells, up to 3 trading days later",
    () =>
      Effect.gen(function* () {
        for (const day of [
          "2026-11-05",
          "2026-11-06",
          "2026-11-09",
          "2026-11-10",
        ])
          assert.deepStrictEqual(
            yield* matched([BOUGHT], [{ day, change: 1_000 }]),
            [`${day} CC`]
          )
        assert.deepStrictEqual(
          yield* matched(
            [
              {
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["sell", 3_000, "2026-11-05"],
                  // Another day's, and one KSEI's record doesn't net.
                  ["buy", 500, "2026-10-01"],
                  ["other", 700, "2026-11-05"],
                ],
              },
            ],
            [{ day: "2026-11-09", change: -2_000 }]
          ),
          ["2026-11-09 CC"]
        )
      })
  )

  it.effect(
    "has no KSEI day on a near miss: other shares, 4 trading days later, a day earlier, another holder key, another stock",
    () =>
      Effect.gen(function* () {
        for (const move of [
          { day: "2026-11-09", change: 1_001 },
          { day: "2026-11-09", change: -1_000 },
          { day: "2026-11-11", change: 1_000 },
          { day: "2026-11-04", change: 1_000 },
          { day: "2026-11-09", change: 1_000, holder: "BUDI SANTOSA" },
          { day: "2026-11-09", change: 1_000, stock: "BBCA" },
        ])
          assert.deepStrictEqual(yield* matched([BOUGHT], [move]), [undefined])
      })
  )

  it.effect("counts trading days, across a holiday and from a weekend", () =>
    Effect.gen(function* () {
      // 25 August 2026, a Tuesday, is a holiday.
      const before: Report = {
        transactions: [["buy", 1_000, "2026-08-21"]],
      }
      assert.deepStrictEqual(
        yield* matched([before], [{ day: "2026-08-27", change: 1_000 }]),
        ["2026-08-27 CC"]
      )
      assert.deepStrictEqual(
        yield* matched([before], [{ day: "2026-08-28", change: 1_000 }]),
        [undefined]
      )
      const saturday: Report = {
        transactions: [["buy", 1_000, "2026-11-07"]],
      }
      assert.deepStrictEqual(
        yield* matched([saturday], [{ day: "2026-11-11", change: 1_000 }]),
        ["2026-11-11 CC"]
      )
      assert.deepStrictEqual(
        yield* matched([saturday], [{ day: "2026-11-12", change: 1_000 }]),
        [undefined]
      )
    })
  )

  it.effect("matches none in a year without a baked schedule", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* matched(
          [{ transactions: [["buy", 1_000, "2099-03-04"]] }],
          [{ day: "2099-03-05", change: 1_000 }]
        ),
        [undefined]
      )
    })
  )

  it.effect(
    "matches the holder by its name of the day, spelled as either source does",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* matched(
            [{ ...BOUGHT, holder: "PT. Dana Lestari, Tbk" }],
            [
              {
                day: "2026-11-09",
                change: 1_000,
                holder: "DANA LESTARI PT",
                firstListedAs: "DANA MAKMUR",
              },
            ]
          ),
          ["2026-11-09 CC"]
        )
      })
  )

  it.effect(
    "sums a report's days against every move they can show: the link opens the newest, the brokers are all of theirs, largest change first",
    () =>
      Effect.gen(function* () {
        const report: Report = {
          transactions: [
            ["buy", 1_000, "2026-11-04"],
            ["buy", 6_000, "2026-11-05"],
            ["sell", 2_000, "2026-11-06"],
          ],
        }
        const moves: ReadonlyArray<Move> = [
          {
            day: "2026-11-06",
            change: 500,
            through: ["PANIN SEKURITAS Tbk, PT"],
          },
          {
            day: "2026-11-09",
            change: 4_600,
            through: ["PT BANK CONTOH", "MANDIRI SEKURITAS"],
          },
          {
            day: "2026-11-10",
            change: -100,
            through: ["MANDIRI SEKURITAS", "BCA SEKURITAS"],
          },
          // After every window: no part of the sum.
          { day: "2026-11-16", change: 900 },
        ]
        assert.deepStrictEqual(yield* matched([report], moves), [
          "2026-11-10 custodian CC GR SQ",
        ])
        // One move of the sum with other shares, and none matches.
        assert.deepStrictEqual(
          yield* matched(
            [report],
            [...moves, { day: "2026-11-11", change: 1 }]
          ),
          [undefined]
        )
      })
  )

  it.effect(
    "takes no moves that cancel out for a report whose buys and sells do",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* matched(
            [
              {
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["sell", 1_000, "2026-11-05"],
                ],
              },
            ],
            [
              { day: "2026-11-06", change: 70 },
              { day: "2026-11-09", change: -70 },
            ]
          ),
          [undefined]
        )
      })
  )

  it.effect(
    "matches New by the shares after and Off list by the shares before, whatever the kind of transaction",
    () =>
      Effect.gen(function* () {
        const entered: Report = {
          before: 4_900_000,
          after: 5_200_000,
          transactions: [["other", 300_000, "2026-11-05"]],
        }
        const joined = (change: number, day = "2026-11-09") =>
          matched([entered], [{ day, change, move: "new" }])
        assert.deepStrictEqual(yield* joined(5_200_000), ["2026-11-09 CC"])
        assert.deepStrictEqual(yield* joined(5_200_001), [undefined])
        assert.deepStrictEqual(yield* joined(4_900_000), [undefined])
        assert.deepStrictEqual(yield* joined(5_200_000, "2026-11-11"), [
          undefined,
        ])
        const left: Report = {
          before: 5_200_000,
          after: 4_900_000,
          transactions: [["sell", 300_000, "2026-11-05"]],
        }
        const gone = (change: number) =>
          matched([left], [{ day: "2026-11-09", change, move: "off list" }])
        assert.deepStrictEqual(yield* gone(-5_200_000), ["2026-11-09 CC"])
        assert.deepStrictEqual(yield* gone(-4_900_000), [undefined])
        // Up and Down go by the trade alone.
        assert.deepStrictEqual(
          yield* matched([entered], [{ day: "2026-11-09", change: 5_200_000 }]),
          [undefined]
        )
      })
  )

  it.effect(
    "matches by no quantity a buy or sell left unstated is part of: its day's, or the whole report's",
    () =>
      Effect.gen(function* () {
        const moved = { day: "2026-11-09", change: 1_000 }
        const inParts = [
          { day: "2026-11-06", change: 400 },
          { day: "2026-11-09", change: 600 },
        ]
        const buy = ["buy", 1_000, "2026-11-05"] as const
        for (const unstated of [
          ["buy", null, "2026-11-05"],
          ["sell", null, "2026-11-05"],
          // Without a usable day, it can be any day's.
          ["buy", 300, null],
          ["buy", 300, "2026-11-31"],
          ["buy", null, null],
        ] satisfies ReadonlyArray<Transaction>)
          for (const moves of [[moved], inParts])
            assert.deepStrictEqual(
              yield* matched([{ transactions: [buy, unstated] }], moves),
              [undefined],
              JSON.stringify([unstated, moves])
            )
        const later: Report = {
          transactions: [buy, ["buy", null, "2026-11-06"]],
        }
        // Another day's leaves this day's known, and the sum of both not.
        assert.deepStrictEqual(yield* matched([later], [moved]), [
          "2026-11-09 CC",
        ])
        assert.deepStrictEqual(yield* matched([later], inParts), [undefined])
        // One that is neither a buy nor a sell is part of no net.
        assert.deepStrictEqual(
          yield* matched(
            [
              {
                transactions: [
                  buy,
                  ["other", null, "2026-11-05"],
                  ["other", null, null],
                ],
              },
            ],
            [moved]
          ),
          ["2026-11-09 CC"]
        )
        // The holding after is stated, whatever the trade.
        assert.deepStrictEqual(
          yield* matched(
            [
              {
                after: 5_200_000,
                transactions: [["buy", null, "2026-11-05"]],
              },
            ],
            [{ day: "2026-11-09", change: 5_200_000, move: "new" }]
          ),
          ["2026-11-09 CC"]
        )
      })
  )

  it.effect("matches a correction and the report it corrects alike", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* matched(
          [BOUGHT, { ...BOUGHT, day: "2026-11-13", correction: true }],
          [{ day: "2026-11-09", change: 1_000 }]
        ),
        ["2026-11-09 CC", "2026-11-09 CC"]
      )
    })
  )

  it.effect(
    "takes no Transfer and no split, whose shares change by over 1% while the percentage doesn't",
    () =>
      Effect.gen(function* () {
        // 1,000 shares on top of 100,000 are 1%, on top of 99,999 more.
        const steady = (held: number, stake: readonly [number, number]) =>
          matched([BOUGHT], [{ day: "2026-11-09", change: 1_000, held, stake }])
        assert.deepStrictEqual(yield* steady(101_000, [600, 600]), [
          "2026-11-09 CC",
        ])
        assert.deepStrictEqual(yield* steady(100_999, [600, 600]), [undefined])
        assert.deepStrictEqual(yield* steady(100_999, [600, 601]), [
          "2026-11-09 CC",
        ])
        assert.deepStrictEqual(
          yield* matched(
            [{ transactions: [["other", 500, "2026-11-05"]], after: 0 }],
            [
              {
                day: "2026-11-09",
                change: 0,
                move: "transfer",
                stake: [600, 600],
              },
            ]
          ),
          [undefined]
        )
      })
  )
})

// Each transaction of `report` with the brokers reported for it, `—` for none.
// A move it doesn't account for is a row without any.
const reported = (report: Report, moves: ReadonlyArray<Move>) =>
  stockOwnershipChanges(BSML, undefined, {}).pipe(
    Effect.provide(world([report], moves)),
    Effect.map(({ rows }) =>
      rows
        .flatMap((row) => (row.kind === "filed" ? row.transactions : []))
        .map(
          ({ kind, day, broker }) =>
            `${kind} ${day ?? "—"} ${broker?._tag === "Reported" ? broker.brokers.join(" ") : "—"}`
        )
    )
  )

describe("a transaction's reported broker", () => {
  it.effect(
    "is the brokers of the move its day agrees with, none on an other transaction or another day",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* reported(
            {
              transactions: [
                ["buy", 400, "2026-11-05"],
                ["buy", 600, "2026-11-05"],
                ["other", 700, "2026-11-05"],
                ["buy", 400, "2026-11-04"],
              ],
            },
            [
              {
                day: "2026-11-09",
                change: 1_000,
                through: ["MANDIRI SEKURITAS", "PT BANK CONTOH"],
              },
            ]
          ),
          [
            "buy 2026-11-05 CC custodian",
            "buy 2026-11-05 CC custodian",
            "other 2026-11-05 —",
            "buy 2026-11-04 —",
          ]
        )
      })
  )

  it.effect(
    "is each day's own where days agree with moves through different brokers",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* reported(
            {
              transactions: [
                ["buy", 1_000, "2026-11-05"],
                ["buy", 2_000, "2026-11-06"],
              ],
            },
            [
              { day: "2026-11-09", change: 1_000 },
              {
                day: "2026-11-10",
                change: 2_000,
                through: ["BCA SEKURITAS"],
              },
            ]
          ),
          ["buy 2026-11-05 CC", "buy 2026-11-06 SQ"]
        )
      })
  )

  it.effect(
    "is the earliest move's where a day agrees with two, the other one a row of its own",
    () =>
      Effect.gen(function* () {
        const moves: ReadonlyArray<Move> = [
          { day: "2026-11-09", change: 1_000, through: ["BCA SEKURITAS"] },
          { day: "2026-11-06", change: 1_000 },
        ]
        assert.deepStrictEqual(yield* reported(BOUGHT, moves), [
          "buy 2026-11-05 CC",
        ])
        const { rows } = yield* stockOwnershipChanges(BSML, undefined, {
          source: "ksei",
        }).pipe(Effect.provide(world([BOUGHT], moves)))
        assert.deepStrictEqual(
          rows.map(({ ksei }) => ksei),
          [
            {
              day: WibDate.make("2026-11-09"),
              brokers: [BrokerCode.make("SQ")],
            },
          ]
        )
      })
  )

  it.effect(
    "is the one broker of all the moves a whole total agrees with, on every buy and sell; none where they went through several",
    () =>
      Effect.gen(function* () {
        const report: Report = {
          transactions: [
            ["buy", 1_000, "2026-11-05"],
            ["sell", 200, "2026-11-06"],
            ["other", 50, "2026-11-06"],
            ["buy", 3_000, "2026-11-06"],
          ],
        }
        const split = (through: string) =>
          reported(report, [
            { day: "2026-11-09", change: 1_900 },
            { day: "2026-11-10", change: 1_900, through: [through] },
          ])
        assert.deepStrictEqual(yield* split("MANDIRI SEKURITAS"), [
          "buy 2026-11-05 CC",
          "sell 2026-11-06 CC",
          "other 2026-11-06 —",
          "buy 2026-11-06 CC",
        ])
        assert.deepStrictEqual(yield* split("BCA SEKURITAS"), [
          "buy 2026-11-05 —",
          "sell 2026-11-06 —",
          "other 2026-11-06 —",
          "buy 2026-11-06 —",
        ])
      })
  )

  it.effect(
    "is no day's where the report has a buy without one, which can be any day's",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* reported(
            { transactions: [...BOUGHT.transactions, ["buy", 300, null]] },
            [{ day: "2026-11-09", change: 1_000 }]
          ),
          ["buy 2026-11-05 —", "buy — —"]
        )
      })
  )

  it.effect(
    "stays with the day that agrees where the whole total doesn't",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* reported(
            {
              transactions: [
                ["buy", 1_000, "2026-11-05"],
                ["buy", 600, "2026-11-06"],
                ["sell", 600, "2026-11-06"],
              ],
            },
            [
              { day: "2026-11-09", change: 1_000 },
              { day: "2026-11-10", change: 50 },
            ]
          ),
          ["buy 2026-11-05 CC", "buy 2026-11-06 —", "sell 2026-11-06 —"]
        )
      })
  )
})

// Each filed row of `reports`, newest first: its brokers, its days with one of
// all it has, then the brokers reported for each transaction, `—` for none.
const brokersOf = (
  reports: ReadonlyArray<Report>,
  moves: ReadonlyArray<Move>,
  filter: InsiderFilter = {}
) =>
  stockOwnershipChanges(BSML, undefined, filter).pipe(
    Effect.provide(world(reports, moves)),
    Effect.map(({ rows }) =>
      rows
        .flatMap((row) => (row.kind === "filed" ? [row] : []))
        .map(({ brokers, transactions }) =>
          [
            brokers.brokers.map(({ broker }) => broker).join(" ") || "—",
            `${brokers.named}/${brokers.days}:`,
            transactions
              .map(({ broker }) =>
                broker?._tag === "Reported" ? broker.brokers.join(" ") : "—"
              )
              .join(", "),
          ].join(" ")
        )
    )
  )

// Each filed row's brokers, with the first and last day a code's link opens
// around.
const linkDaysOf = (
  reports: ReadonlyArray<Report>,
  moves: ReadonlyArray<Move>
) =>
  stockOwnershipChanges(BSML, undefined, {}).pipe(
    Effect.provide(world(reports, moves)),
    Effect.map(({ rows }) =>
      rows.flatMap((row) =>
        row.kind === "filed"
          ? [
              row.brokers.brokers.map(
                ({ broker, first, last }) => `${broker} ${first} ${last}`
              ),
            ]
          : []
      )
    )
  )

describe("a trade day's reported broker, where the ownership change has other moves", () => {
  it.effect(
    "links around its trades' filed days, and around KSEI's where the row has no trade of its own through it",
    () =>
      Effect.gen(function* () {
        // The newer ownership change's trade shares the older one's move.
        assert.deepStrictEqual(
          yield* linkDaysOf(
            [
              {
                day: "2026-11-13",
                transactions: [["buy", 1_000, "2026-11-06"]],
              },
              BOUGHT,
            ],
            [{ day: "2026-11-09", change: 1_000 }]
          ),
          [["CC 2026-11-09 2026-11-09"], ["CC 2026-11-05 2026-11-05"]]
        )
        // A day of several brokers, which KSEI's record can't tell apart.
        assert.deepStrictEqual(
          yield* linkDaysOf(
            [
              {
                transactions: [
                  ["sell", 500, "2026-11-05"],
                  ["buy", 1_500, "2026-11-05"],
                ],
              },
            ],
            [
              {
                day: "2026-11-09",
                change: 1_000,
                through: ["MANDIRI SEKURITAS", "BCA SEKURITAS"],
              },
            ]
          ),
          [["CC 2026-11-05 2026-11-05", "SQ 2026-11-05 2026-11-05"]]
        )
        // Such a day counts for its own brokers alone: a broker of another day
        // has neither its shares, which would list it first, nor its day.
        assert.deepStrictEqual(
          yield* linkDaysOf(
            [
              {
                transactions: [
                  ["sell", 500, "2026-11-05"],
                  ["buy", 1_500, "2026-11-05"],
                  ["buy", 100, "2026-11-20"],
                ],
              },
            ],
            [
              {
                day: "2026-11-09",
                change: 1_000,
                through: ["MANDIRI SEKURITAS", "BCA SEKURITAS"],
              },
              {
                day: "2026-11-24",
                change: 100,
                through: ["AJAIB SEKURITAS ASIA"],
              },
            ]
          ),
          [
            [
              "CC 2026-11-05 2026-11-05",
              "SQ 2026-11-05 2026-11-05",
              "XC 2026-11-20 2026-11-20",
            ],
          ]
        )
        // A corrected report, with its own trade's day.
        const corrected = {
          before: 4_000,
          after: 5_000,
        }
        assert.deepStrictEqual(
          yield* linkDaysOf(
            [
              {
                ...corrected,
                day: "2026-11-13",
                correction: true,
                transactions: [["buy", 1_000, "2026-11-05"]],
              },
              {
                ...corrected,
                transactions: [["buy", 1_000, "2026-11-06"]],
              },
            ],
            [{ day: "2026-11-09", change: 1_000 }]
          ),
          [["CC 2026-11-05 2026-11-05"], ["CC 2026-11-06 2026-11-06"]]
        )
      })
  )

  it.effect(
    "is none where another ownership change's trade has the only move of its size, though the row lists that move's",
    () =>
      Effect.gen(function* () {
        const reports: ReadonlyArray<Report> = [
          { day: "2026-11-13", transactions: [["buy", 1_000, "2026-11-06"]] },
          BOUGHT,
        ]
        const moves = [{ day: "2026-11-09", change: 1_000 }]
        const both = ["CC 0/1: —", "CC 1/1: CC"]
        assert.deepStrictEqual(yield* brokersOf(reports, moves), both)
        // The filter keeps what the cell lists.
        assert.deepStrictEqual(
          yield* brokersOf(reports, moves, { broker: BrokerCode.make("CC") }),
          both
        )
      })
  )

  it.effect(
    "is a sum's one broker where the sum's other moves are no trade's, and none where one is another ownership change's",
    () =>
      Effect.gen(function* () {
        const moves = [
          { day: "2026-11-09", change: 1_000 },
          { day: "2026-11-10", change: 1_300 },
          { day: "2026-11-10", change: 700, identity: 2 },
        ]
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["buy", 2_000, "2026-11-06"],
                ],
              },
            ],
            moves
          ),
          ["CC 2/2: CC, CC"]
        )
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                day: "2026-11-13",
                transactions: [["buy", 3_000, "2026-11-06"]],
              },
              BOUGHT,
            ],
            moves
          ),
          ["CC 0/1: —", "CC 1/1: CC"]
        )
      })
  )

  it.effect(
    "is no sum's whose moves another ownership change's sum has too, unless one corrects the other",
    () =>
      Effect.gen(function* () {
        const summing = (first: number, more?: Partial<Report>): Report => ({
          before: 5_000,
          after: 8_000,
          transactions: [
            ["buy", first, "2026-11-05"],
            ["buy", 3_000 - first, "2026-11-06"],
          ],
          ...more,
        })
        const moves = [{ day: "2026-11-09", change: 3_000 }]
        const later = { day: "2026-11-13" }
        assert.deepStrictEqual(
          yield* brokersOf([summing(1_200, later), summing(1_000)], moves),
          ["CC 0/2: —, —", "CC 0/2: —, —"]
        )
        assert.deepStrictEqual(
          yield* brokersOf(
            [summing(1_000, { ...later, correction: true }), summing(1_000)],
            moves
          ),
          ["CC 2/2: CC, CC", "CC 2/2: CC, CC"]
        )
      })
  )

  it.effect(
    "is none of a sum with a move whose account KSEI's record leaves out",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* brokersOf(
            [BOUGHT],
            [
              { day: "2026-11-09", change: 700 },
              { day: "2026-11-10", change: 300, through: [] },
            ]
          ),
          ["CC 1/1: —"]
        )
      })
  )

  it.effect(
    "is none for a sale after the one that took the holding off the list",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                before: 6_000,
                after: 4_500,
                transactions: [
                  ["sell", 500, "2026-11-05"],
                  ["sell", 1_000, "2026-11-06"],
                ],
              },
            ],
            [{ day: "2026-11-09", move: "off list", change: -6_000 }]
          ),
          ["CC 1/2: CC, —"]
        )
      })
  )

  it.effect(
    "is none for a day that bought as much as it sold, though the ownership change's sum has one broker",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["buy", 600, "2026-11-06"],
                  ["sell", 600, "2026-11-06"],
                ],
              },
            ],
            [
              { day: "2026-11-09", change: 300 },
              { day: "2026-11-10", change: 700 },
            ]
          ),
          ["CC 1/3: CC, —, —"]
        )
      })
  )

  it.effect(
    "is on a replaced report what it is on the one that stands for it, where its own figures agree",
    () =>
      Effect.gen(function* () {
        const FIRST: Report = {
          before: 4_000,
          after: 5_000,
          transactions: [["buy", 1_000, "2026-11-05"]],
        }
        const SECOND: Report = { ...FIRST, day: "2026-11-13", correction: true }
        const listed: Move = { day: "2026-11-09", move: "new", change: 5_000 }
        assert.deepStrictEqual(yield* brokersOf([SECOND, FIRST], [listed]), [
          "CC 1/1: CC",
          "CC 1/1: CC",
        ])
        // It ends at another holding, so the New move is none of its.
        assert.deepStrictEqual(
          yield* brokersOf([SECOND, { ...FIRST, after: 5_100 }], [listed]),
          ["CC 1/1: CC", "— 0/1: —"]
        )
        // The correction moves its day, and the trade is one still.
        const up: Move = { day: "2026-11-09", change: 1_000 }
        const LATER: Report = {
          ...FIRST,
          transactions: [["buy", 1_000, "2026-11-06"]],
        }
        assert.deepStrictEqual(yield* brokersOf([SECOND, LATER], [up]), [
          "CC 1/1: CC",
          "CC 1/1: CC",
        ])
      })
  )

  it.effect(
    "is one broker's on both sides of a day whose net has one, and with several none, though the row lists them and counts both",
    () =>
      Effect.gen(function* () {
        const through = (...brokers: ReadonlyArray<string>) =>
          brokersOf(
            [
              {
                transactions: [
                  ["sell", 500, "2026-11-05"],
                  ["buy", 1_500, "2026-11-05"],
                ],
              },
            ],
            [{ day: "2026-11-09", change: 1_000, through: brokers }]
          )
        assert.deepStrictEqual(yield* through("MANDIRI SEKURITAS"), [
          "CC 2/2: CC, CC",
        ])
        assert.deepStrictEqual(
          yield* through("MANDIRI SEKURITAS", "BCA SEKURITAS"),
          ["CC SQ 2/2: —, —"]
        )
      })
  )

  it.effect(
    "is a New or Off list move's where that has one broker, and with several only where the trade is the whole holding",
    () =>
      Effect.gen(function* () {
        const listing = (before: number, ...through: ReadonlyArray<string>) =>
          brokersOf(
            [
              {
                before,
                after: 5_000,
                transactions: [["buy", 5_000 - before, "2026-11-05"]],
              },
            ],
            [{ day: "2026-11-09", move: "new", change: 5_000, through }]
          )
        const CC = "MANDIRI SEKURITAS"
        const SQ = "BCA SEKURITAS"
        assert.deepStrictEqual(yield* listing(4_000, CC), ["CC 1/1: CC"])
        // SQ can have held the rest since before.
        assert.deepStrictEqual(yield* listing(4_000, CC, SQ), ["CC SQ 1/1: —"])
        assert.deepStrictEqual(yield* listing(0, CC, SQ), ["CC SQ 1/1: CC SQ"])
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                before: 5_000,
                after: 4_000,
                transactions: [["sell", 1_000, "2026-11-05"]],
              },
            ],
            [
              {
                day: "2026-11-09",
                move: "off list",
                change: -5_000,
                through: [CC, SQ],
              },
            ]
          ),
          ["CC SQ 1/1: —"]
        )
      })
  )

  it.effect(
    "is none on a replaced report for a trade that found the move of one both state, or whose own is by a holding it doesn't state",
    () =>
      Effect.gen(function* () {
        // Two trades of one size against the correction's one.
        const TWO: Report = {
          transactions: [
            ["buy", 1_000, "2026-11-05"],
            ["buy", 1_000, "2026-11-06"],
          ],
        }
        const ONE: Report = {
          day: "2026-11-13",
          correction: true,
          transactions: [["buy", 1_000, "2026-11-06"]],
        }
        assert.deepStrictEqual(
          yield* brokersOf([ONE, TWO], [{ day: "2026-11-09", change: 1_000 }]),
          ["CC 1/1: CC", "CC 1/2: —, CC"]
        )
        const FIRST: Report = {
          before: 3_800,
          after: 5_100,
          transactions: [
            ["buy", 200, "2026-11-03"],
            ["buy", 1_000, "2026-11-05"],
          ],
        }
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              { ...FIRST, day: "2026-11-13", after: 5_000, correction: true },
              FIRST,
            ],
            [
              { day: "2026-11-04", change: 200, through: ["BCA SEKURITAS"] },
              { day: "2026-11-09", move: "new", change: 5_000 },
            ]
          ),
          ["CC SQ 2/2: SQ, CC", "SQ 1/2: SQ, —"]
        )
      })
  )

  it.effect(
    "is on every report before the last of a chain of corrections that KSEI's record agrees with, by a trade or their sum",
    () =>
      Effect.gen(function* () {
        const states = (
          day: string,
          ...transactions: ReadonlyArray<Transaction>
        ): Report => ({
          day,
          before: 4_000,
          after: 7_000,
          correction: day !== "2026-11-12",
          transactions,
        })
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              states("2026-11-17", ["buy", 8_000, "2026-11-05"]),
              states(
                "2026-11-16",
                ["buy", 1_000, "2026-11-05"],
                ["buy", 2_000, "2026-11-06"]
              ),
              states("2026-11-13", ["buy", 1_000, "2026-11-05"]),
              // In the sum of the two moves the correction's trades have.
              states("2026-11-12", ["buy", 3_000, "2026-11-05"]),
            ],
            [
              { day: "2026-11-09", change: 1_000 },
              { day: "2026-11-10", change: 2_000 },
            ]
          ),
          ["— 0/1: —", "CC 2/2: CC, CC", "CC 1/1: CC", "CC 1/1: CC"]
        )
      })
  )

  it.effect(
    "is none on a replaced report either, where the one that stands for it only shares another ownership change's move",
    () =>
      Effect.gen(function* () {
        const SHARES: Report = {
          day: "2026-11-13",
          transactions: [["buy", 1_000, "2026-11-06"]],
        }
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              { ...SHARES, day: "2026-11-16", correction: true },
              SHARES,
              BOUGHT,
            ],
            [{ day: "2026-11-09", change: 1_000 }]
          ),
          ["CC 0/1: —", "CC 0/1: —", "CC 1/1: CC"]
        )
        // Of a sum with that move, the one that stands for it having a move of
        // its own on another day.
        const FIRST: Report = {
          day: "2026-11-23",
          before: 5_000,
          after: 7_200,
          transactions: [["buy", 1_500, "2026-11-05"]],
        }
        assert.deepStrictEqual(
          yield* brokersOf(
            [
              {
                ...FIRST,
                day: "2026-11-24",
                correction: true,
                transactions: [
                  ["buy", 1_500, "2026-11-05"],
                  ["buy", 700, "2026-11-12"],
                ],
              },
              FIRST,
              BOUGHT,
            ],
            [
              { day: "2026-11-09", change: 1_000 },
              { day: "2026-11-09", change: 500, identity: 2 },
              { day: "2026-11-16", change: 700 },
            ]
          ),
          ["CC 1/2: —, CC", "CC 0/1: —", "CC 1/1: CC"]
        )
      })
  )
})

// `row` as its day, its source and its holder.
const named = ({ day, kind, holder }: InsiderRow) => `${day} ${kind} ${holder}`

const listed = (
  reports: ReadonlyArray<Report>,
  moves: ReadonlyArray<Move>,
  filter: InsiderFilter = {}
) =>
  stockOwnershipChanges(BSML, undefined, filter).pipe(
    Effect.provide(world(reports, moves)),
    Effect.map(({ rows }) => rows.map(named))
  )

describe("a KSEI move no report accounts for", () => {
  it.effect(
    "is a row of its own at its KSEI day: the stake and shares on both sides, the net change, the brokers and the KSEI day",
    () =>
      Effect.gen(function* () {
        const { rows } = yield* stockOwnershipChanges(BSML, undefined, {}).pipe(
          Effect.provide(
            world(
              [],
              [
                {
                  day: "2026-11-09",
                  holder: "PT Dana Lestari",
                  change: -1_054,
                  stake: [612, 611],
                  held: 9_000_000,
                  through: ["PT BANK CONTOH", "MANDIRI SEKURITAS"],
                },
              ]
            )
          )
        )
        assert.deepStrictEqual<ReadonlyArray<unknown>>(rows, [
          {
            kind: "ksei",
            key: "KSEI:2026-11-09:DANA LESTARI#1",
            day: "2026-11-09",
            holder: "PT Dana Lestari",
            holderKey: "DANA LESTARI",
            role: undefined,
            move: "down",
            percentBefore: 6.12,
            percentAfter: 6.11,
            sharesBefore: 9_001_054,
            sharesAfter: 9_000_000,
            netChange: -1_054,
            ksei: { day: "2026-11-09", brokers: ["custodian", "CC"] },
          },
        ])
      })
  )

  it.effect(
    "states only KSEI's side of New and Off list, and no net change",
    () =>
      Effect.gen(function* () {
        const { rows } = yield* stockOwnershipChanges(BSML, undefined, {}).pipe(
          Effect.provide(
            world(
              [],
              [
                {
                  day: "2026-11-10",
                  change: 5_200_000,
                  held: 5_200_000,
                  move: "new",
                  stake: [null, 512],
                },
                {
                  day: "2026-11-09",
                  change: -5_100_000,
                  move: "off list",
                  stake: [503, null],
                },
              ]
            )
          )
        )
        assert.deepStrictEqual(
          rows.map((row) => [
            row.percentBefore,
            row.percentAfter,
            row.sharesBefore,
            row.sharesAfter,
            row.netChange,
          ]),
          [
            [undefined, 5.12, undefined, 5_200_000, undefined],
            [5.03, undefined, 5_100_000, undefined, undefined],
          ]
        )
      })
  )

  it.effect(
    "folds into a report once it is read, and is no row where a report on another page accounts for it",
    () =>
      Effect.gen(function* () {
        const moves = [{ day: "2026-11-09", change: 1_000 }]
        assert.deepStrictEqual(yield* listed([], moves), [
          "2026-11-09 ksei BUDI SANTOSO",
        ])
        assert.deepStrictEqual(yield* listed([BOUGHT], moves), [
          "2026-11-12 filed BUDI SANTOSO",
        ])
        // The report that accounts for it is the oldest of 51, on page 2.
        const { rows, older } = yield* stockOwnershipChanges(
          BSML,
          undefined,
          {}
        ).pipe(
          Effect.provide(
            world(
              [
                BOUGHT,
                ...Array.from({ length: 50 }, () => ({
                  holder: "SARI WIJAYA",
                  day: "2026-12-01",
                  transactions: [],
                })),
              ],
              moves
            )
          )
        )
        assert.lengthOf(rows, 50)
        assert.isTrue(rows.every(({ kind }) => kind === "filed"))
        assert.isDefined(older)
        // Filtered to KSEI, whose rows no report is on.
        assert.deepStrictEqual(
          yield* listed([BOUGHT], moves, { source: "ksei" }),
          []
        )
      })
  )

  describe("of one of two holders with its name and percentage that day", () => {
    const first: Move = {
      day: "2026-11-09",
      against: "2026-11-06",
      stake: [600, 600],
      change: 500,
      held: 6_000_001,
    }
    const second: Move = { ...first, identity: 2, change: 700, held: 6_000_999 }
    // The shares before and after and the net change of each move listed, by
    // identity.
    const holdings = (...moves: ReadonlyArray<Move>) =>
      stockOwnershipChanges(BSML, undefined, {}).pipe(
        Effect.provide(world([], moves)),
        Effect.map(({ rows }) =>
          rows.map((row) => [row.sharesBefore, row.sharesAfter, row.netChange])
        )
      )

    it.effect("has its own holding, by the one it changed from", () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* holdings(first, second), [
          [5_999_501, 6_000_001, 500],
          [6_000_299, 6_000_999, 700],
        ])
        assert.deepStrictEqual(
          yield* holdings(first, { ...second, renamedFrom: "BUDI LAMA" }),
          [
            [5_999_501, 6_000_001, 500],
            [6_000_299, 6_000_999, 700],
          ]
        )
        // New's whole holding is its change.
        const joined: Move = {
          ...second,
          move: "new",
          change: 6_000_999,
          stake: [null, 600],
        }
        assert.deepStrictEqual(yield* holdings(first, joined), [
          [5_999_501, 6_000_001, 500],
          [undefined, 6_000_999, undefined],
        ])
      })
    )

    it.effect(
      "states no holding where the record can't say whose is whose",
      () =>
        Effect.gen(function* () {
          assert.deepStrictEqual(
            yield* holdings(first, { ...second, change: 500 }),
            [
              [undefined, undefined, 500],
              [undefined, undefined, 500],
            ]
          )
        })
    )

    it.effect("is no split, or is one, whoever's it is", () =>
      Effect.gen(function* () {
        const split = { ...first, change: 4_800_000 }
        assert.deepStrictEqual(
          yield* holdings(split, { ...second, change: 4_800_000 }),
          []
        )
      })
    )
  })

  it.effect("is neither a Transfer nor a split", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* listed(
          [],
          [
            {
              day: "2026-11-09",
              change: 0,
              move: "transfer",
              stake: [600, 600],
            },
            {
              day: "2026-11-10",
              change: 8_000_000,
              held: 10_000_000,
              stake: [600, 600],
            },
          ]
        ),
        []
      )
    })
  )

  it.effect(
    "isn't listed where a report past the read's row budget could account for it",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* listed(
            [
              BOUGHT,
              // Alone fills the budget, so BOUGHT, of 12 November, isn't read.
              {
                day: "2026-11-20",
                transactions: Array.from(
                  { length: FILED_ROWS - 1 },
                  () => ["buy", 1, "2026-10-01"] as const
                ),
              },
            ],
            [
              // BOUGHT's own.
              { day: "2026-11-09", change: 1_000 },
              // Three trading days after 12 November, and four.
              { day: "2026-11-17", change: 3 },
              { day: "2026-11-18", change: 4 },
              // A holder whose every report is read.
              { day: "2026-11-09", change: 1_000, holder: "SARI WIJAYA" },
            ],
            { source: "ksei" }
          ),
          ["2026-11-18 ksei BUDI SANTOSO", "2026-11-09 ksei SARI WIJAYA"]
        )
      })
  )

  it.effect("has a name of no word its key keeps", () =>
    Effect.gen(function* () {
      const { rows } = yield* stockOwnershipChanges(BSML, undefined, {}).pipe(
        Effect.provide(
          world([], [{ day: "2026-11-09", change: 1_000, holder: "PT. TBK" }])
        )
      )
      assert.deepStrictEqual(
        rows.map(({ holder, holderKey: key }) => [holder, key]),
        [["PT. TBK", undefined]]
      )
    })
  )
})

describe("a filed trade and the moves of its size", () => {
  // Each filed row's KSEI day, newest published first, then the page keys of the
  // moves listed as filed by nobody.
  const days = (reports: ReadonlyArray<Report>, moves: ReadonlyArray<Move>) =>
    stockOwnershipChanges(BSML, undefined, {}).pipe(
      Effect.provide(world(reports, moves)),
      Effect.map(({ rows }) => ({
        filed: rows.flatMap((row): ReadonlyArray<string | undefined> =>
          row.kind === "filed" ? [row.ksei?.day] : []
        ),
        unfiled: rows.flatMap((row): ReadonlyArray<string> =>
          row.kind === "ksei" ? [row.key] : []
        ),
      }))
    )
  const key = (day: string, identity = 1) =>
    `KSEI:${day}:BUDI SANTOSO#${identity}`
  const both: ReadonlyArray<Move> = [
    { day: "2026-11-06", change: 1_000 },
    { day: "2026-11-10", change: 1_000 },
  ]
  const boughtOn = (date: string, more: Partial<Report> = {}): Report => ({
    transactions: [["buy", 1_000, date]],
    ...more,
  })

  it.effect("accounts for one of them, the earliest: the other is listed", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* days([BOUGHT], both), {
        filed: ["2026-11-06"],
        unfiled: [key("2026-11-10")],
      })
      // On one day, two holders of its key: whose it is, no report says.
      assert.deepStrictEqual(
        yield* days(
          [BOUGHT],
          [
            { day: "2026-11-09", change: 1_000, identity: 2 },
            { day: "2026-11-09", change: 1_000 },
          ]
        ),
        { filed: ["2026-11-09"], unfiled: [key("2026-11-09", 2)] }
      )
    })
  )

  it.effect("leaves the next trade of the same size its own", () =>
    Effect.gen(function* () {
      // As KDTN's holder filed them.
      const sold = (date: string, day: string): Report => ({
        day,
        transactions: [["sell", 500_000, date]],
      })
      const reports = [
        sold("2026-11-27", "2026-12-03"),
        sold("2026-11-30", "2026-12-04"),
      ]
      const moves = ["2026-12-01", "2026-12-02"].map((day) => ({
        day,
        change: -500_000,
      }))
      for (const stored of [reports, [...reports].reverse()])
        assert.deepStrictEqual(yield* days(stored, moves), {
          filed: ["2026-12-02", "2026-12-01"],
          unfiled: [],
        })
      // As one report's two days, and with one move for the two.
      const two: Report = {
        transactions: [
          ["sell", 500_000, "2026-11-30"],
          ["sell", 500_000, "2026-11-27"],
          ["buy", 7, "2026-10-01"],
        ],
      }
      assert.deepStrictEqual(yield* days([two], moves), {
        filed: ["2026-12-02"],
        unfiled: [],
      })
      assert.deepStrictEqual(yield* days(reports, moves.slice(0, 1)), {
        filed: ["2026-12-01", "2026-12-01"],
        unfiled: [],
      })
    })
  )

  it.effect("is one trade however many reports state it", () =>
    Effect.gen(function* () {
      const one = {
        filed: ["2026-11-06", "2026-11-06"],
        unfiled: [key("2026-11-10")],
      }
      for (const again of [
        boughtOn("2026-11-05", { day: "2026-11-13", correction: true }),
        boughtOn("2026-11-05", { day: "2026-11-13" }),
        // Its shares in two transactions.
        {
          day: "2026-11-13",
          transactions: [
            ["buy", 400, "2026-11-05"],
            ["buy", 600, "2026-11-05"],
          ],
        } satisfies Report,
      ])
        assert.deepStrictEqual(yield* days([BOUGHT, again], both), one)
    })
  )

  it.effect(
    "is still one where a correction moves its day, the corrected day first",
    () =>
      Effect.gen(function* () {
        const corrected = (from: string, to: string) => [
          boughtOn(from, { before: 5_000, after: 6_000 }),
          boughtOn(to, {
            day: "2026-11-13",
            before: 5_000,
            after: 6_000,
            correction: true,
          }),
        ]
        for (const [from, to] of [
          ["2026-11-05", "2026-11-06"],
          ["2026-11-06", "2026-11-05"],
        ] as const)
          assert.deepStrictEqual(yield* days(corrected(from, to), both), {
            filed: ["2026-11-06", "2026-11-06"],
            unfiled: [key("2026-11-10")],
          })
        // Each day reaches a move of its own: the corrected one is the trade's.
        assert.deepStrictEqual(
          yield* days(corrected("2026-11-05", "2026-11-09"), [
            { day: "2026-11-06", change: 1_000 },
            { day: "2026-11-11", change: 1_000 },
          ]),
          {
            filed: ["2026-11-11", undefined],
            unfiled: [key("2026-11-06")],
          }
        )
        // Only the correction's day reaches the move, or only the other's.
        assert.deepStrictEqual(
          yield* days(corrected("2026-10-05", "2026-11-05"), both),
          { filed: ["2026-11-06", undefined], unfiled: [key("2026-11-10")] }
        )
        assert.deepStrictEqual(
          yield* days(corrected("2026-11-05", "2026-10-05"), both),
          { filed: [undefined, "2026-11-06"], unfiled: [key("2026-11-10")] }
        )
      })
  )

  it.effect(
    "has the size a correction states, and the first one where only that agrees",
    () =>
      Effect.gen(function* () {
        const reports: ReadonlyArray<Report> = [
          BOUGHT,
          {
            day: "2026-11-13",
            correction: true,
            transactions: [
              ["buy", 1_000, "2026-11-05"],
              ["buy", 500, "2026-11-05"],
            ],
          },
        ]
        const small = { day: "2026-11-06", change: 1_000 }
        const large = { day: "2026-11-09", change: 1_500 }
        assert.deepStrictEqual(yield* days(reports, [small, large]), {
          filed: ["2026-11-09", undefined],
          unfiled: [key("2026-11-06")],
        })
        assert.deepStrictEqual(yield* days(reports, [small]), {
          filed: [undefined, "2026-11-06"],
          unfiled: [],
        })
      })
  )

  it.effect(
    "has its move in the New or Off list one its holding agrees with, and none of its own size beside it",
    () =>
      Effect.gen(function* () {
        const entered = boughtOn("2026-11-05", {
          before: 5_199_000,
          after: 5_200_000,
        })
        const joined: Move = {
          day: "2026-11-06",
          change: 5_200_000,
          move: "new",
        }
        const up = { day: "2026-11-09", change: 1_000 }
        assert.deepStrictEqual(yield* days([entered], [joined, up]), {
          filed: ["2026-11-06"],
          unfiled: [key("2026-11-09")],
        })
        // A correction states no holding, so it goes by its trade alone, and
        // what it corrects goes with it.
        assert.deepStrictEqual(
          yield* days(
            [
              entered,
              boughtOn("2026-11-05", { day: "2026-11-13", correction: true }),
            ],
            [joined, up]
          ),
          {
            filed: ["2026-11-09", "2026-11-09"],
            unfiled: [key("2026-11-06")],
          }
        )
        // Off the list for a day, and back at the same holding.
        const back: ReadonlyArray<Move> = [
          joined,
          { day: "2026-11-09", change: -5_200_000, move: "off list" },
          { ...joined, day: "2026-11-10" },
        ]
        assert.deepStrictEqual(yield* days([entered], back), {
          filed: ["2026-11-06"],
          unfiled: [key("2026-11-10"), key("2026-11-09")],
        })
        const left: Report = {
          before: 5_200_000,
          after: 5_199_000,
          transactions: [["sell", 1_000, "2026-11-05"]],
        }
        assert.deepStrictEqual(
          yield* days(
            [left],
            [
              { day: "2026-11-06", change: -5_200_000, move: "off list" },
              { day: "2026-11-09", change: -1_000 },
            ]
          ),
          { filed: ["2026-11-06"], unfiled: [key("2026-11-09")] }
        )
      })
  )

  it.effect(
    "lists moves that cancel out beside the one a trade already has, on a report that also bought and sold as much in a day",
    () =>
      Effect.gen(function* () {
        const others = [
          { day: "2026-11-09", change: 300 },
          { day: "2026-11-10", change: -300 },
        ]
        for (const report of [
          BOUGHT,
          {
            transactions: [
              ["buy", 1_000, "2026-11-05"],
              ["buy", 70, "2026-11-06"],
              ["sell", 70, "2026-11-06"],
            ],
          } satisfies Report,
        ])
          assert.deepStrictEqual(
            yield* days(
              [report],
              [{ day: "2026-11-06", change: 1_000 }, ...others]
            ),
            {
              filed: ["2026-11-06"],
              unfiled: [key("2026-11-10"), key("2026-11-09")],
            }
          )
      })
  )

  it.effect.each([
    [
      "off the list by the first, and new with the second",
      {
        before: 1_000,
        after: 2_500,
        transactions: [
          ["sell", 1_000, "2026-11-03"],
          ["buy", 2_000, "2026-11-05"],
          ["buy", 500, "2026-11-06"],
        ],
      },
      [
        { day: "2026-11-05", move: "off list", change: -1_000 },
        { day: "2026-11-09", move: "new", change: 2_000 },
        { day: "2026-11-10", change: 500 },
      ],
      { filed: ["2026-11-10"], unfiled: [] },
    ],
    [
      // The New one is no trade's size nor the holding it ends at: the sum's.
      "off the list by the first, and up with the last",
      {
        before: 5_200,
        after: 6_200,
        transactions: [
          ["sell", 1_000, "2026-11-03"],
          ["buy", 1_500, "2026-11-04"],
          ["buy", 500, "2026-11-05"],
        ],
      },
      [
        { day: "2026-11-05", move: "off list", change: -5_200 },
        { day: "2026-11-06", move: "new", change: 5_700 },
        { day: "2026-11-09", change: 500 },
      ],
      { filed: ["2026-11-09"], unfiled: [] },
    ],
    [
      "new with the first, at the holding the last comes back to",
      {
        before: 4_900,
        after: 5_500,
        transactions: [
          ["buy", 600, "2026-11-02"],
          ["sell", 300, "2026-11-04"],
          ["buy", 300, "2026-11-05"],
        ],
      },
      [
        { day: "2026-11-04", move: "new", change: 5_500 },
        { day: "2026-11-06", change: -300 },
        { day: "2026-11-09", change: 300 },
      ],
      { filed: ["2026-11-09"], unfiled: [] },
    ],
    [
      "back at the holding an earlier report's New one shows",
      {
        before: 5_200,
        after: 5_200,
        transactions: [
          ["buy", 100, "2026-11-03"],
          ["sell", 100, "2026-11-04"],
        ],
      },
      [
        { day: "2026-11-04", move: "new", change: 5_200 },
        { day: "2026-11-05", change: 100 },
        { day: "2026-11-06", change: -100 },
      ],
      { filed: ["2026-11-06"], unfiled: [] },
    ],
    [
      // The buy of the 3rd made the New one, which the sum alone tells.
      "with no move but the holding's for one after it",
      {
        before: 5_050,
        after: 5_150,
        transactions: [
          ["sell", 100, "2026-11-02"],
          ["buy", 300, "2026-11-03"],
          ["sell", 100, "2026-11-09"],
        ],
      },
      [
        { day: "2026-11-04", move: "off list", change: -5_050 },
        { day: "2026-11-05", move: "new", change: 5_250 },
        { day: "2026-11-11", change: -100 },
      ],
      { filed: ["2026-11-11"], unfiled: [] },
    ],
  ] satisfies ReadonlyArray<
    readonly [string, Report, ReadonlyArray<Move>, unknown]
  >)(
    "gives trades after the one a stated holding shows their own moves: %s",
    ([, report, moves, found]: readonly [
      string,
      Report,
      ReadonlyArray<Move>,
      unknown,
    ]) =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* days([report], moves), found)
      })
  )

  it.effect(
    "gives a trade its own move where another report's trade reached the holding both state",
    () =>
      Effect.gen(function* () {
        const reached: Report = {
          day: "2026-11-11",
          before: 4_900,
          after: 5_200,
          transactions: [["buy", 300, "2026-11-02"]],
        }
        const came: Report = {
          day: "2026-11-12",
          before: 5_300,
          after: 5_200,
          transactions: [["sell", 100, "2026-11-04"]],
        }
        assert.deepStrictEqual(
          (yield* days(
            [came, reached],
            [
              { day: "2026-11-04", move: "new", change: 5_200 },
              { day: "2026-11-06", change: -100 },
            ]
          )).unfiled,
          []
        )
      })
  )

  it.effect(
    "sums a report's trades where one of them only shares another's move",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* days(
            [
              {
                transactions: [
                  ["buy", 100, "2026-11-02"],
                  ["buy", 100, "2026-11-03"],
                ],
              },
            ],
            [
              { day: "2026-11-04", change: 100 },
              { day: "2026-11-05", change: 60 },
              { day: "2026-11-06", change: 40 },
            ]
          ),
          { filed: ["2026-11-06"], unfiled: [] }
        )
      })
  )

  it.effect(
    "lists a move of a sale's size made before the holding it starts from",
    () =>
      Effect.gen(function* () {
        // 5,200 to 5,000 with no report, then the filed sale from 5,000.
        assert.deepStrictEqual(
          yield* days(
            [
              {
                before: 5_000,
                after: 4_800,
                transactions: [["sell", 200, "2026-11-03"]],
              },
            ],
            [
              { day: "2026-11-03", change: -200 },
              { day: "2026-11-05", move: "off list", change: -5_000 },
            ]
          ),
          { filed: ["2026-11-05"], unfiled: [key("2026-11-03")] }
        )
      })
  )

  it.effect(
    "names on a replaced report no move of another report's that states the same trade",
    () =>
      Effect.gen(function* () {
        // Newest first: the correction to 1,500, what it corrects, and
        // another report that states the 1,000 too.
        const small = { before: 10_000, after: 11_000 }
        assert.deepStrictEqual(
          yield* days(
            [
              boughtOn("2026-11-05", { day: "2026-11-11", ...small }),
              {
                day: "2026-11-13",
                correction: true,
                ...small,
                transactions: [["buy", 1_500, "2026-11-05"]],
              },
              {
                day: "2026-11-10",
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["buy", 7, "2026-10-01"],
                ],
              },
            ],
            [
              { day: "2026-11-06", change: 1_000 },
              { day: "2026-11-09", change: 1_500 },
            ]
          ),
          { filed: ["2026-11-09", undefined, "2026-11-06"], unfiled: [] }
        )
      })
  )

  it.effect(
    "is one trade in a chain of corrections whose last agrees with no move",
    () =>
      Effect.gen(function* () {
        const chain = [
          boughtOn("2026-11-05", { day: "2026-11-11", before: 5_000 }),
          boughtOn("2026-11-06", {
            day: "2026-11-12",
            before: 5_000,
            correction: true,
          }),
          {
            day: "2026-11-13",
            before: 5_000,
            correction: true,
            transactions: [["buy", 1_001, "2026-11-06"]],
          } satisfies Report,
        ]
        assert.deepStrictEqual(
          yield* days(chain, [
            { day: "2026-11-09", change: 1_000 },
            { day: "2026-11-10", change: 1_000 },
          ]),
          {
            filed: [undefined, "2026-11-09", "2026-11-09"],
            unfiled: [key("2026-11-10")],
          }
        )
      })
  )

  it.effect(
    "takes no report as another's again where they differ late in a date's text",
    () =>
      Effect.gen(function* () {
        const dated = (year: number, day: string, after: number): Report => ({
          day,
          before: 5_000,
          after,
          transactions: [
            ["buy", 1_000, "2026-11-05"],
            ["other", 7, `22 Desember ${year}`],
          ],
        })
        assert.deepStrictEqual(
          yield* days(
            [
              dated(2025, "2026-11-11", 6_000),
              dated(2026, "2026-11-12", 7_000),
            ],
            [
              { day: "2026-11-06", move: "new", change: 6_000 },
              { day: "2026-11-09", change: 1_000 },
            ]
          ),
          {
            // The older's holding is the New move's, and the trade in it.
            filed: ["2026-11-06", "2026-11-06"],
            unfiled: [key("2026-11-09")],
          }
        )
      })
  )

  it.effect(
    "gives trades the moves of their size, not a later New move with the holding they end at",
    () =>
      Effect.gen(function* () {
        // As NSSS's record of June 2026: off the list a day, and back.
        assert.deepStrictEqual(
          yield* days(
            [
              {
                before: 10_000,
                after: 9_100,
                transactions: [
                  ["sell", 1_000, "2026-11-05"],
                  ["buy", 100, "2026-11-06"],
                ],
              },
            ],
            [
              { day: "2026-11-05", change: -1_000 },
              { day: "2026-11-06", change: 100 },
              { day: "2026-11-09", move: "off list", change: -9_100 },
              { day: "2026-11-10", move: "new", change: 9_100 },
            ]
          ),
          { filed: ["2026-11-10"], unfiled: [key("2026-11-09")] }
        )
      })
  )

  it.effect(
    "sums a report's trades where one of them has no move of its own",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* days(
            [
              {
                transactions: [
                  ["buy", 1_000, "2026-11-05"],
                  ["buy", 500, "2026-11-06"],
                ],
              },
            ],
            [
              { day: "2026-11-06", change: 1_000 },
              { day: "2026-11-09", change: 200 },
              { day: "2026-11-10", change: 300 },
            ]
          ),
          { filed: ["2026-11-10"], unfiled: [] }
        )
      })
  )

  it.effect(
    "takes no part of a day the read's line budget cuts for the whole of it, and lists none it can't judge",
    () =>
      Effect.gen(function* () {
        // Fewer newer lines leave the day whole: its 150 isn't the 100 filed.
        for (const [newer, unfiled] of [
          [KSEI_LINES - 2, ["2026-11-11", "2026-11-06", "2026-11-06"]],
          [KSEI_LINES - 1, []],
        ] as const) {
          const { rows } = yield* stockOwnershipChanges(BSML, undefined, {
            holder: HolderKey.make("BUDI SANTOSO"),
          }).pipe(
            Effect.provide(
              world(
                [
                  {
                    transactions: [
                      ["buy", 75, "2026-11-04"],
                      ["buy", 25, "2026-11-05"],
                    ],
                  },
                ],
                [
                  { day: "2026-11-06", change: 100 },
                  { day: "2026-11-06", change: 50, identity: 2 },
                  // A trade of the cut day could have made it.
                  { day: "2026-11-11", change: 7 },
                  ...Array.from({ length: newer - 1 }, (_, index) => ({
                    holder: "ANDI WIJAYA",
                    day: "2026-11-12",
                    change: 1,
                    identity: index + 1,
                  })),
                ]
              )
            )
          )
          assert.deepStrictEqual(
            rows.flatMap((row) => (row.kind === "ksei" ? [row.day] : [])),
            unfiled.map((day) => WibDate.make(day))
          )
          for (const row of rows)
            if (row.kind === "filed") assert.isUndefined(row.ksei)
        }
      }),
    { timeout: 20_000 }
  )

  it.effect(
    "leaves one a report past the read's row budget could account for unlisted, and one it couldn't listed",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* days(
            [
              boughtOn("2026-11-05", { day: "2026-11-20" }),
              {
                day: "2026-11-12",
                transactions: Array.from(
                  { length: FILED_ROWS - 1 },
                  () => ["buy", 1, "2026-10-01"] as const
                ),
              },
            ],
            [...both, { day: "2026-11-18", change: 1_000 }]
          ),
          {
            filed: ["2026-11-06", undefined],
            unfiled: [key("2026-11-18")],
          }
        )
      })
  )
})

describe("a KSEI move's role", () => {
  const MOVE: Move = { day: "2026-11-09", change: 77 }
  const roles = (
    reports: ReadonlyArray<Report>,
    moves: ReadonlyArray<Move> = [MOVE]
  ) =>
    stockOwnershipChanges(BSML, undefined, { source: "ksei" }).pipe(
      Effect.provide(world(reports, moves)),
      Effect.map(({ rows }) => rows.map(({ role }) => role))
    )
  const says = (
    director: boolean | null,
    day: string,
    more: Partial<Report> = {}
  ): Report => ({ day, director, transactions: [], ...more })

  it.effect(
    "is what its holder's newest report for the stock states, one published after the move or a correction included",
    () =>
      Effect.gen(function* () {
        for (const [reports, role] of [
          [[says(true, "2026-10-01")], "director-or-commissioner"],
          [[says(false, "2026-10-01")], "neither"],
          // Appointed, then resigned, in either order of storing.
          [[says(true, "2026-10-01"), says(false, "2026-10-02")], "neither"],
          [
            [says(true, "2026-10-02"), says(false, "2026-10-01")],
            "director-or-commissioner",
          ],
          [
            [says(false, "2026-10-01"), says(true, "2026-12-01")],
            "director-or-commissioner",
          ],
          [
            [
              says(false, "2026-10-01"),
              says(true, "2026-10-02", { correction: true }),
            ],
            "director-or-commissioner",
          ],
          // Published at one instant: the later disclosure key.
          [
            [says(false, "2026-10-01"), says(true, "2026-10-01")],
            "director-or-commissioner",
          ],
          [[says(true, "2026-10-01"), says(false, "2026-10-01")], "neither"],
        ] satisfies ReadonlyArray<
          readonly [ReadonlyArray<Report>, InsiderRow["role"]]
        >)
          assert.deepStrictEqual(yield* roles(reports), [role])
      })
  )

  it.effect(
    "is none without a report of the same stock and holder key, or where the newest states none, whatever an older one does",
    () =>
      Effect.gen(function* () {
        for (const reports of [
          [],
          [says(true, "2026-10-01", { stock: "BBCA" })],
          [says(true, "2026-10-01", { holder: "BUDI SANTOSA" })],
          [says(null, "2026-10-01")],
          [says(true, "2026-10-01"), says(null, "2026-10-02")],
        ])
          assert.deepStrictEqual(yield* roles(reports), [undefined])
        // Another stock's newer report changes nothing.
        assert.deepStrictEqual(
          yield* roles([
            says(true, "2026-10-01"),
            says(false, "2026-10-02", { stock: "BBCA" }),
          ]),
          ["director-or-commissioner"]
        )
      })
  )

  it.effect("goes by the name of the day, spelled as either source does", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* roles(
          [says(true, "2026-10-01", { holder: "PT. Dana Lestari, Tbk" })],
          [
            {
              ...MOVE,
              holder: "DANA LESTARI PT",
              firstListedAs: "DANA MAKMUR",
            },
          ]
        ),
        ["director-or-commissioner"]
      )
    })
  )

  it.effect(
    "is the newest report's where that one is past the read's row budget",
    () =>
      Effect.gen(function* () {
        // The newest report of the stock alone fills the budget, so none of
        // BUDI SANTOSO's is read.
        const filled = says(false, "2026-11-20", {
          holder: "SARI WIJAYA",
          transactions: Array.from(
            { length: FILED_ROWS - 1 },
            () => ["buy", 1, "2026-10-01"] as const
          ),
        })
        const moves: ReadonlyArray<Move> = [
          { day: "2026-11-20", change: 77 },
          { day: "2026-11-19", change: 78, holder: "SARI WIJAYA" },
        ]
        assert.deepStrictEqual(
          yield* roles(
            [says(false, "2026-10-01"), says(true, "2026-10-02"), filled],
            moves
          ),
          ["director-or-commissioner", "neither"]
        )
        assert.deepStrictEqual(
          yield* roles(
            [says(true, "2026-10-01"), says(null, "2026-10-02"), filled],
            moves
          ),
          [undefined, "neither"]
        )
      })
  )
})

describe("one list of both sources", () => {
  it.effect(
    "goes by the published day and the KSEI day, newest first, filed first within a day",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* listed(
            [
              { holder: "ANI", day: "2026-11-10", transactions: [] },
              { holder: "BUDI", day: "2026-11-12", transactions: [] },
              // Traded long before it was published.
              {
                holder: "CITRA",
                day: "2026-11-11",
                transactions: [["buy", 7, "2026-09-01"]],
              },
            ],
            [
              { holder: "DEWI", day: "2026-11-13", change: 1 },
              { holder: "FAJAR", day: "2026-11-11", change: 1 },
              { holder: "EKO", day: "2026-11-11", change: 9 },
              { holder: "GITA", day: "2026-11-09", change: 1 },
            ]
          ),
          [
            "2026-11-13 ksei DEWI",
            "2026-11-12 filed BUDI",
            "2026-11-11 filed CITRA",
            "2026-11-11 ksei EKO",
            "2026-11-11 ksei FAJAR",
            "2026-11-10 filed ANI",
            "2026-11-09 ksei GITA",
          ]
        )
      })
  )

  it.effect(
    "is filtered to filed or KSEI rows, alone and with the other filters",
    () =>
      Effect.gen(function* () {
        const reports: ReadonlyArray<Report> = [
          {
            holder: "PT Dana Lestari",
            day: "2026-11-12",
            transactions: [["buy", 5, "2026-11-10"]],
          },
          {
            holder: "BUDI",
            day: "2026-11-11",
            transactions: [["sell", 5, "2026-11-10"]],
          },
        ]
        const moves: ReadonlyArray<Move> = [
          { holder: "DANA LESTARI PT", day: "2026-11-10", change: 77 },
          { holder: "SARI", day: "2026-11-09", change: 78 },
        ]
        const dana = "2026-11-12 filed PT Dana Lestari"
        const budi = "2026-11-11 filed BUDI"
        const danaKsei = "2026-11-10 ksei DANA LESTARI PT"
        const sariKsei = "2026-11-09 ksei SARI"
        const holder = HolderKey.make("DANA LESTARI")
        for (const [filter, expected] of [
          [{}, [dana, budi, danaKsei, sariKsei]],
          [{ source: "filed" }, [dana, budi]],
          [{ source: "ksei" }, [danaKsei, sariKsei]],
          [{ holder }, [dana, danaKsei]],
          [{ holder, source: "filed" }, [dana]],
          [{ holder, source: "ksei" }, [danaKsei]],
          [{ hasBuy: true }, [dana]],
          [{ hasSell: true }, [budi]],
          [{ hasBuy: true, source: "filed" }, [dana]],
          [{ hasBuy: true, source: "ksei" }, []],
          [{ hasSell: true, source: "ksei" }, []],
          // SARI never filed, and neither of the others is a director.
          [{ role: "director-or-commissioner" }, []],
        ] satisfies ReadonlyArray<
          readonly [InsiderFilter, ReadonlyArray<string>]
        >)
          assert.deepStrictEqual(
            yield* listed(reports, moves, filter),
            expected,
            JSON.stringify(filter)
          )
      })
  )

  it.effect(
    "filtered to directors and commissioners, keeps the moves of a holder whose newest report calls it one",
    () =>
      Effect.gen(function* () {
        const reports: ReadonlyArray<Report> = [
          { holder: "ANI", day: "2026-10-01", director: true },
          // A director until the newest says otherwise, or says nothing.
          { holder: "BUDI", day: "2026-10-01", director: true },
          { holder: "BUDI", day: "2026-10-02", director: false },
          { holder: "CITRA", day: "2026-10-01", director: true },
          { holder: "CITRA", day: "2026-10-02", director: null },
          { holder: "DEWI", day: "2026-10-01", director: false },
          { holder: "DEWI", day: "2026-10-02", director: true },
        ].map((report) => ({ ...report, transactions: [] }))
        const moves = ["ANI", "BUDI", "CITRA", "DEWI", "EKO"].map((holder) => ({
          holder,
          day: "2026-11-09",
          change: 77,
        }))
        const role = "director-or-commissioner"
        const ksei = ["2026-11-09 ksei ANI", "2026-11-09 ksei DEWI"]
        for (const [filter, expected] of [
          [{ role, source: "ksei" }, ksei],
          [
            { role },
            [
              ...ksei,
              // A filed row goes by its own role.
              "2026-10-02 filed DEWI",
              "2026-10-01 filed CITRA",
              "2026-10-01 filed BUDI",
              "2026-10-01 filed ANI",
            ],
          ],
          [
            { role, source: "ksei", holder: HolderKey.make("DEWI") },
            ["2026-11-09 ksei DEWI"],
          ],
          [{ role, source: "ksei", holder: HolderKey.make("BUDI") }, []],
          // A move states no buy or sell, whoever's it is.
          [{ role, hasBuy: true }, []],
        ] satisfies ReadonlyArray<
          readonly [InsiderFilter, ReadonlyArray<string>]
        >)
          assert.deepStrictEqual(
            yield* listed(reports, moves, filter),
            expected,
            JSON.stringify(filter)
          )
      })
  )
})

describe("the pages of both sources", () => {
  const CC = BrokerCode.make("CC")
  const CC_NAME = "MANDIRI SEKURITAS"
  const HOLDERS = ["ANI", "BUDI", "CITRA", "DEWI", "EKO", "FAJAR", "GITA"]
  // Six days of 30 reports, all published at one instant of the day, and six
  // of 28 KSEI moves, overlapping by three: nearly every page boundary falls
  // inside a tie of one source or the other. A third of the reports are directors',
  // and so, by the report each made before them all, is every other holder
  // with moves.
  const days = (from: number) =>
    Array.from({ length: 6 }, (_, index) => `2026-11-0${from + index}`)
  const REPORTS: ReadonlyArray<Report> = [
    ...Array.from({ length: 14 }, (_, index) => ({
      day: "2026-10-30",
      holder: `${HOLDERS[index % 7]} K${index}`,
      director: index % 2 === 0,
      transactions: [],
    })),
    ...days(1).flatMap((day) =>
      Array.from({ length: 30 }, (_, index) => ({
        day,
        holder: `${HOLDERS[index % 7]} F${index}`,
        director: index % 3 === 0,
        transactions: [
          [index % 2 === 0 ? "buy" : "sell", 1 + index, "2026-10-01"],
        ] as const,
        // One in three matched against an older build of the day, so not current.
        inferred: { broker: "CC", stale: index % 3 === 2 },
      }))
    ),
  ]
  const MOVES: ReadonlyArray<Move> = days(4).flatMap((day) =>
    Array.from({ length: 28 }, (_, index) => ({
      day,
      holder: `${HOLDERS[index % 7]} K${index % 14}`,
      // Two holders of one key on a day are two identities.
      ...(index >= 14 && { identity: 2 }),
      change: 1_000_000 + index,
      through: ["PT BANK CONTOH", ...(index % 2 === 0 ? [CC_NAME] : [])],
    }))
  )
  const rowId = (row: InsiderRow) =>
    row.kind === "ksei" ? row.key : `${row.disclosure} ${row.number}`

  // The rows of each page, Older from the newest to the end, then Newer from
  // the last back to the newest, each walk newest first.
  const walk = Effect.fnUntraced(function* (filter: InsiderFilter) {
    const layer = world(REPORTS, MOVES)
    const at = (page?: PageKey) =>
      stockOwnershipChanges(BSML, page, filter).pipe(Effect.provide(layer))
    const older = [yield* at()]
    for (let next = older[0]?.older; next !== undefined;) {
      const page = yield* at(next)
      older.push(page)
      next = page.older
    }
    const newer = []
    let last = older.at(-1)
    while (last !== undefined) {
      newer.unshift(last)
      last = last.newer === undefined ? undefined : yield* at(last.newer)
    }
    return { older, newer }
  })

  const FILTERS: ReadonlyArray<
    readonly [name: string, filter: InsiderFilter, rows: number]
  > = [
    ["no filter", {}, 362],
    ["Filed", { source: "filed" }, 194],
    ["KSEI", { source: "ksei" }, 168],
    ["Has buy", { hasBuy: true }, 90],
    ["Has sell and Filed", { hasSell: true, source: "filed" }, 90],
    ["a holder", { holder: HolderKey.make("ANI K0") }, 13],
    [
      "Directors and commissioners",
      { role: "director-or-commissioner" },
      7 + 60 + 84,
    ],
    [
      "Directors and commissioners and KSEI",
      { role: "director-or-commissioner", source: "ksei" },
      84,
    ],
    ["a broker", { broker: CC }, 120 + 84],
    ["a broker and Filed", { broker: CC, source: "filed" }, 120],
    ["a broker and KSEI", { broker: CC, source: "ksei" }, 84],
    ["a broker and Has buy", { broker: CC, hasBuy: true }, 60],
    ["a broker and Has sell", { broker: CC, hasSell: true }, 60],
    [
      "a broker and a holder",
      { broker: CC, holder: HolderKey.make("ANI K0") },
      12,
    ],
    [
      "a broker and Directors and commissioners",
      { broker: CC, role: "director-or-commissioner" },
      60 + 84,
    ],
  ]
  it.effect.each(FILTERS)(
    "hold every row once and in order, Older and Newer alike: %s",
    ([, filter, total]) =>
      Effect.gen(function* () {
        const { older, newer } = yield* walk(filter)
        // Every row the seed makes, in the list's order, by the rule stated
        // apart from the read: day, filed first, then the later key for a
        // report and the earlier for a move.
        const filed = REPORTS.map((report, index) => ({
          day: report.day ?? "",
          source: 0,
          id: `${(report.day ?? "").replaceAll("-", "")}120000-${String(index).padStart(5, "0")} 1`,
          holder: report.holder ?? "",
          director: report.director === true,
          buy: report.transactions[0] && report.transactions[0][0] === "buy",
          throughCC: report.inferred !== undefined && !report.inferred.stale,
        }))
        const ksei = MOVES.map((move) => ({
          day: move.day,
          source: 1,
          id: `KSEI:${move.day}:${move.holder}#${move.identity ?? 1}`,
          holder: move.holder ?? "",
          director: /K\d*[02468]$/.test(move.holder ?? ""),
          buy: undefined,
          throughCC: move.through?.includes(CC_NAME) === true,
        }))
        const expected = [...filed, ...ksei]
          .filter(
            ({ source, holder, director, buy, throughCC }) =>
              (filter.source === undefined ||
                source === (filter.source === "ksei" ? 1 : 0)) &&
              (filter.holder === undefined || holder === filter.holder) &&
              (filter.role === undefined || director) &&
              (filter.broker === undefined || throughCC) &&
              (filter.hasBuy === undefined || buy === true) &&
              (filter.hasSell === undefined || buy === false)
          )
          .sort((a, b) => {
            if (a.day !== b.day) return a.day < b.day ? 1 : -1
            if (a.source !== b.source) return a.source - b.source
            return (a.id < b.id ? 1 : -1) * (a.source === 0 ? 1 : -1)
          })
          .map(({ id }) => id)
        assert.lengthOf(expected, total)
        for (const pages of [older, newer]) {
          assert.deepStrictEqual(
            pages.flatMap(({ rows }) => rows.map(rowId)),
            expected
          )
          // Older's pages are full but the last; Newer's lead back to the
          // very same ones.
          assert.deepStrictEqual(
            pages.map(({ rows }) => rows.length),
            older.map(({ rows }) => rows.length)
          )
        }
        assert.isUndefined(older[0]?.newer)
        assert.isUndefined(older.at(-1)?.older)
      })
  )

  it.effect(
    "open from a page key shared before KSEI's rows: the list from that report on, or up to it",
    () =>
      Effect.gen(function* () {
        const layer = world(
          [
            { holder: "ANI", day: "2026-11-10", transactions: [] },
            { holder: "BUDI", day: "2026-11-10", transactions: [] },
            { holder: "CITRA", day: "2026-11-12", transactions: [] },
          ],
          [
            { holder: "DEWI", day: "2026-11-12", change: 1 },
            { holder: "EKO", day: "2026-11-10", change: 1 },
            { holder: "FAJAR", day: "2026-11-09", change: 1 },
          ]
        )
        const at = (page: PageKey) =>
          stockOwnershipChanges(BSML, page, {}).pipe(
            Effect.provide(layer),
            Effect.map(({ rows }) => rows.map(named))
          )
        const budi = DisclosureKey.make("20261110120000-00001")
        assert.deepStrictEqual(yield* at({ older: budi }), [
          "2026-11-10 filed ANI",
          "2026-11-10 ksei EKO",
          "2026-11-09 ksei FAJAR",
        ])
        assert.deepStrictEqual(yield* at({ newer: budi }), [
          "2026-11-12 filed CITRA",
          "2026-11-12 ksei DEWI",
        ])
      })
  )

  it.effect(
    "open from a KSEI move's page key once a report accounts for it: its place in the list stays",
    () =>
      Effect.gen(function* () {
        const moves: ReadonlyArray<Move> = [
          { holder: "DEWI", day: "2026-11-10", change: 1 },
          { day: "2026-11-09", change: 1_000 },
          { holder: "SARI", day: "2026-11-09", change: 1 },
          { holder: "EKO", day: "2026-11-06", change: 1 },
        ]
        const at = (reports: ReadonlyArray<Report>, page: PageKey) =>
          stockOwnershipChanges(BSML, page, {}).pipe(
            Effect.provide(world(reports, moves)),
            Effect.map(({ rows }) => rows.map(named))
          )
        const key = KseiMoveKey.make("KSEI:2026-11-09:BUDI SANTOSO#1")
        for (const reports of [[], [BOUGHT]])
          assert.deepStrictEqual(yield* at(reports, { older: key }), [
            "2026-11-09 ksei SARI",
            "2026-11-06 ksei EKO",
          ])
        assert.deepStrictEqual(yield* at([BOUGHT], { newer: key }), [
          "2026-11-12 filed BUDI SANTOSO",
          "2026-11-10 ksei DEWI",
        ])
        // With nothing past its place, it leads to the newest page.
        const last = KseiMoveKey.make("KSEI:2026-11-06:EKO#1")
        const { rows, older, newer } = yield* stockOwnershipChanges(
          BSML,
          { older: last },
          {}
        ).pipe(Effect.provide(world([BOUGHT], moves)))
        assert.deepStrictEqual(
          { rows, older, newer },
          { rows: [], older: undefined, newer: {} }
        )
      })
  )
})

describe("the whole tab with KSEI moves", () => {
  const tab = (
    reports: ReadonlyArray<Report>,
    moves: ReadonlyArray<Move>,
    filter: InsiderFilter = {}
  ) =>
    insiderTab(BSML, undefined, filter, WibDate.make("2026-12-01")).pipe(
      Effect.provide(world(reports, moves))
    )
  const UNFILED: ReadonlyArray<Move> = [
    { day: "2026-11-09", change: 5_000 },
    { day: "2026-11-10", change: 6_000, holder: "PT Dana Lestari" },
  ]

  it.effect(
    "leaves them out of insider net buying, and says nothing of what it counted of them",
    () =>
      Effect.gen(function* () {
        const filed = yield* tab([BOUGHT], [])
        const both = yield* tab([BOUGHT], UNFILED)
        assert.isDefined(filed.netBuying)
        assert.deepStrictEqual(both.netBuying, filed.netBuying)
        assert.deepStrictEqual(
          both.changes.rows.map((row) => [row.kind, "counting" in row]),
          [
            ["filed", true],
            ["ksei", false],
            ["ksei", false],
          ]
        )
      })
  )

  it.effect(
    "names a filtered holder with no report as KSEI's record does, else as its report",
    () =>
      Effect.gen(function* () {
        const holder = HolderKey.make("DANA LESTARI")
        assert.strictEqual(
          (yield* tab([BOUGHT], UNFILED, { holder })).holder,
          "PT Dana Lestari"
        )
        assert.strictEqual(
          (yield* tab([{ ...BOUGHT, holder: "Dana Lestari, PT" }], UNFILED, {
            holder,
          })).holder,
          "Dana Lestari, PT"
        )
      })
  )
})
