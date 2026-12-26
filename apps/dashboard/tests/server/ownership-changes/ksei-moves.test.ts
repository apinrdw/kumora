// The Insider tab's filed rows and KSEI's record at the page's read (spec
// apinrdw/kumora#1171, ticket #1172): which KSEI moves an ownership change's
// report accounts for, the day its KSEI link opens and the brokers it names.
import { assert, describe, it } from "@effect/vitest"
import { StockCode } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { holderKey } from "@/server/holdings/holder-key"
import { stockOwnershipChanges } from "@/server/ownership-changes/stock-page"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const BSML = StockCode.make("BSML")

type Transaction = readonly [
  kind: "buy" | "sell" | "other",
  shares: number | null,
  date: string | null,
]

// A report of one holder in an ownership change of its own, published at noon
// WIB of `day`.
interface Report {
  readonly day?: string
  readonly holder?: string
  readonly stock?: string
  readonly before?: number | null
  readonly after?: number | null
  readonly correction?: boolean
  readonly transactions: ReadonlyArray<Transaction>
}

// A day's line of a holder in KSEI's record, as the above-5% parse run
// derives it. `stake` is its % × 100 before and after, null off the list, and
// `held` its shares that day.
interface Move {
  readonly day: string
  readonly holder?: string
  // The name its identity was first listed under, when renamed since.
  readonly firstListedAs?: string
  readonly stock?: string
  readonly move?: "new" | "up" | "down" | "transfer" | "off list"
  readonly change: number
  readonly stake?: readonly [before: number | null, now: number | null]
  readonly held?: number
  readonly through?: ReadonlyArray<string>
}

const world = (reports: ReadonlyArray<Report>, moves: ReadonlyArray<Move>) => {
  const holdings = memoryHoldingsDb()
  const archive = memoryArchiveDb()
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
      "INSERT INTO ownership_change_holder VALUES (?, 1, ?, ?, 0, ?, ?, NULL, NULL, 1)",
      key,
      holder,
      keyOf(holder),
      report.before ?? null,
      report.after ?? null
    )
    report.transactions.forEach(([kind, shares, date], number) =>
      run(
        "INSERT INTO ownership_change_transaction VALUES (?, 1, ?, ?, 'direct', ?, 100, ?, NULL)",
        key,
        number + 1,
        kind,
        shares,
        date
      )
    )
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
        "stake_now, trend) VALUES (?, ?, ?, 'Issuer', ?, '[]', ?, ?, ?, ?, ?, '[]')",
      move.day,
      stock,
      `${keyOf(move.firstListedAs ?? holder)}#1`,
      holder,
      kind,
      JSON.stringify(move.through ?? ["MANDIRI SEKURITAS"]),
      move.change,
      before,
      now
    )
    if (now !== null)
      run(
        "INSERT INTO above_5_holder VALUES (?, ?, ?, 'Issuer', ?, ?, ?, ?)",
        move.day,
        stock,
        index + 1,
        holder,
        keyOf(holder),
        move.held ?? 10_000_000,
        now
      )
  })
  return Layer.merge(holdings.layer, archive.layer)
}

// Each row's KSEI day and brokers, newest published first; undefined where
// KSEI's record has no move the row accounts for.
const matched = (reports: ReadonlyArray<Report>, moves: ReadonlyArray<Move>) =>
  stockOwnershipChanges(BSML, undefined, {}).pipe(
    Effect.provide(world(reports, moves)),
    Effect.map(({ rows }) =>
      rows.map(({ ksei }) => ksei && [ksei.day, ...ksei.brokers].join(" "))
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

// Each transaction of the newest report with the brokers reported for it, `—`
// for none.
const reported = (report: Report, moves: ReadonlyArray<Move>) =>
  stockOwnershipChanges(BSML, undefined, {}).pipe(
    Effect.provide(world([report], moves)),
    Effect.map(({ rows }) =>
      rows[0]?.transactions.map(
        ({ kind, day, broker }) =>
          `${kind} ${day ?? "—"} ${broker?.brokers.join(" ") ?? "—"}`
      )
    )
  )

describe("a transaction's reported broker", () => {
  it.effect(
    "is the brokers of the move its day agrees with, on every buy and sell of the day, none on an other transaction or another day",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* reported(
            {
              transactions: [
                ["sell", 500, "2026-11-05"],
                ["buy", 1_500, "2026-11-05"],
                ["other", 700, "2026-11-05"],
                ["buy", 400, "2026-11-04"],
                ["buy", 300, null],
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
            "sell 2026-11-05 CC custodian",
            "buy 2026-11-05 CC custodian",
            "other 2026-11-05 —",
            "buy 2026-11-04 —",
            "buy — —",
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
    "isn't told where a day agrees with two moves through different brokers, and is where both went through one",
    () =>
      Effect.gen(function* () {
        const twice = (through: string) =>
          reported(BOUGHT, [
            { day: "2026-11-06", change: 1_000 },
            { day: "2026-11-09", change: 1_000, through: [through] },
          ])
        assert.deepStrictEqual(yield* twice("BCA SEKURITAS"), [
          "buy 2026-11-05 —",
        ])
        assert.deepStrictEqual(yield* twice("MANDIRI SEKURITAS"), [
          "buy 2026-11-05 CC",
        ])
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
            // In no total: its day isn't stated.
            ["buy", 70, null],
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
          "buy — —",
        ])
        assert.deepStrictEqual(yield* split("BCA SEKURITAS"), [
          "buy 2026-11-05 —",
          "sell 2026-11-06 —",
          "other 2026-11-06 —",
          "buy 2026-11-06 —",
          "buy — —",
        ])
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
