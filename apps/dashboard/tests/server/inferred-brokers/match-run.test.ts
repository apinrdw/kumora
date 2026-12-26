// Spec apinrdw/kumora#1177, "The run", ticket #1179: which filed days a run
// matches, against a hot day's object and a cold day's tape, what it stores,
// and what makes it match a day again.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import {
  DAYS_PER_RUN,
  DAYS_TRIED_PER_RUN,
} from "@/server/inferred-brokers/match-run"

import { stockbitTrade, tradingDay } from "../market-live/day-harness.ts"
import { memorySql } from "../market-live/sql.ts"
import { type Trade, world } from "./world.ts"

const DAY = "2026-12-15"
const REBUILT = "2026-12-22T08:00:00.000Z"
const REREAD = "2026-12-22T14:00:00.000Z"

// AA bought 100 lots of BUMI at 200 in two trades and sold none; CC sold
// them, and 300 more to BB at 205.
const TRADES: ReadonlyArray<Trade> = [
  ["BUMI", "AA", "CC", 200, 60],
  ["TLKM", "AA", "BB", 3_000, 5],
  ["BUMI", "BB", "CC", 205, 300],
  ["BUMI", "AA", "CC", 200, 40],
  ["BUMI", "BB", "DD", 200, 500, "NG"],
]
const nine = Date.parse(`${DAY}T02:00:00.000Z`)

// Day `n` before DAY.
const back = (n: number) =>
  new Date(Date.parse(DAY) - n * 86_400_000).toISOString().slice(0, 10)

describe("an inferred broker run", () => {
  it.effect(
    "stores each holder's side of a day with its outcome, and the trades behind a named broker",
    () =>
      Effect.gen(function* () {
        const { build, file, matches, run, trades } = world()
        yield* build(DAY, TRADES)
        yield* file("change-1", "BUMI", [
          [
            ["buy", 6_000, 200, DAY],
            ["buy", 4_000, 200, DAY],
            ["sell", 1_000, 200, DAY],
            ["other", 1_000, 200, DAY],
          ],
          [["sell", 500, 999, DAY]],
        ])
        assert.deepStrictEqual(yield* run, {
          matched: 1,
          failed: 0,
          asked: [DAY],
        })
        assert.deepStrictEqual(matches(), [
          `change-1 1 buy ${DAY} named AA exact ${DAY} 100`,
          `change-1 1 sell ${DAY} named CC price ${DAY} 100`,
          `change-1 2 sell ${DAY} none`,
        ])
        assert.deepStrictEqual(trades("change-1"), [
          [nine, 200, 60],
          [nine + 3_000, 200, 40],
          [nine, 200, 60],
          [nine + 3_000, 200, 40],
        ])
      })
  )

  it.effect(
    "reads a day's trades once however many ownership changes name it, and nothing the next time",
    () =>
      Effect.gen(function* () {
        const { asks, build, file, matches, run } = world()
        yield* build(DAY, TRADES)
        for (const name of ["change-1", "change-2", "change-3"])
          yield* file(name, name === "change-3" ? "TLKM" : "BUMI", [
            [["buy", 10_000, 200, DAY]],
          ])
        yield* run
        // Three pages of two trades and the end.
        assert.strictEqual(asks.length, 4)
        const first = matches()
        assert.strictEqual(first.length, 3)

        assert.deepStrictEqual(yield* run, {
          matched: 0,
          failed: 0,
          asked: [],
        })
        assert.deepStrictEqual(matches(), first)
      })
  )

  it.effect(
    "leaves out a day not built, a transaction with no day and a change with no stock",
    () =>
      Effect.gen(function* () {
        const { build, file, matches, run } = world()
        yield* build(DAY, TRADES)
        yield* file("change-1", "BUMI", [
          [
            ["buy", 10_000, 200, back(1)],
            ["buy", 10_000, 200, null],
          ],
        ])
        yield* file("change-2", null, [[["buy", 10_000, 200, DAY]]])
        assert.deepStrictEqual((yield* run).asked, [])
        assert.deepStrictEqual(matches(), [])

        // Built since, it is matched.
        yield* build(back(1), TRADES)
        yield* run
        assert.deepStrictEqual(matches(), [
          `change-1 1 buy ${back(1)} named AA exact ${back(1)} 100`,
        ])
      })
  )

  it.effect(
    "matches again only the change read again, whose old match goes at the read",
    () =>
      Effect.gen(function* () {
        const { build, file, matches, run, trades, holdings } = world()
        yield* build(DAY, TRADES)
        yield* file("change-1", "BUMI", [[["buy", 10_000, 200, DAY]]])
        yield* file("change-2", "BUMI", [[["buy", 10_000, 200, DAY]]])
        yield* run

        yield* file("change-1", "BUMI", [[["sell", 30_000, 205, DAY]]], REREAD)
        assert.deepStrictEqual(matches(), [
          `change-2 1 buy ${DAY} named AA exact ${DAY} 100`,
        ])
        assert.deepStrictEqual(trades("change-1"), [])

        holdings.statements.length = 0
        assert.strictEqual((yield* run).matched, 1)
        assert.deepStrictEqual(matches(), [
          `change-1 1 sell ${DAY} named CC price ${DAY} 300`,
          `change-2 1 buy ${DAY} named AA exact ${DAY} 100`,
        ])
        assert.isFalse(
          holdings.statements.some(({ params }) =>
            params.some((param) => String(param).includes("change-2"))
          )
        )
      })
  )

  it.effect("matches a rebuilt day again, its old trades replaced", () =>
    Effect.gen(function* () {
      const { build, file, matches, run, trades } = world()
      yield* build(DAY, TRADES)
      yield* build(back(1), TRADES)
      yield* file("change-1", "BUMI", [
        [
          ["buy", 10_000, 200, DAY],
          ["buy", 10_000, 200, back(1)],
        ],
      ])
      yield* run

      yield* build(DAY, [["BUMI", "DD", "CC", 200, 100]], REBUILT)
      assert.deepStrictEqual((yield* run).asked, [DAY])
      assert.deepStrictEqual(matches(), [
        `change-1 1 buy ${back(1)} named AA exact ${back(1)} 100`,
        `change-1 1 buy ${DAY} named DD exact ${DAY} 100`,
      ])
      assert.deepStrictEqual(trades("change-1").slice(2), [[nine, 200, 100]])
    })
  )

  for (const [what, stale] of [
    ["an older version of the rule", "rule_version = rule_version - 1"],
    // Stored after the change was read again, by a run that began before.
    ["an earlier read of the change", "parsed_at = '2026-12-19T14:00:00.000Z'"],
  ] as const)
    it.effect(`matches again what ${what} matched`, () =>
      Effect.gen(function* () {
        const { build, file, holdings, matches, run } = world()
        yield* build(DAY, TRADES)
        yield* file("change-1", "BUMI", [[["buy", 10_000, 200, DAY]]])
        yield* run
        const current = matches()
        holdings.database.exec(
          `UPDATE inferred_broker_match SET ${stale}, broker = 'ZZ'`
        )
        assert.deepStrictEqual((yield* run).asked, [DAY])
        assert.deepStrictEqual(matches(), current)
      })
    )

  it.effect(
    "goes past a day that fails, and matches it once it can be read",
    () =>
      Effect.gen(function* () {
        const { build, failing, file, matches, record, run } = world()
        for (const day of [DAY, back(1)]) yield* build(day, TRADES)
        yield* file("change-1", "BUMI", [
          [
            ["buy", 10_000, 200, DAY],
            ["buy", 10_000, 200, back(1)],
          ],
        ])
        failing.add(DAY)
        assert.deepStrictEqual(yield* run, {
          matched: 1,
          failed: 1,
          asked: [DAY, back(1)],
        })
        assert.strictEqual(matches().length, 1)
        assert.deepInclude(record(), {
          outcome: "partial",
          daysMatched: 1,
          daysFailed: 1,
        })

        failing.clear()
        assert.deepStrictEqual((yield* run).asked, [DAY])
        assert.strictEqual(matches().length, 2)
        assert.deepInclude(record(), {
          outcome: "complete",
          daysMatched: 1,
          daysFailed: 0,
        })
      })
  )

  it.effect("records why it ended when its days couldn't be listed", () =>
    Effect.gen(function* () {
      const { holdings, record, run } = world()
      holdings.failBatch = () => true
      yield* Effect.flip(run)
      assert.deepInclude(record(), { outcome: "failed", daysMatched: 0 })
      assert.isString(record()?.["error"])
      assert.isString(record()?.["finishedAt"])
    })
  )

  it.effect("leaves a day whose matches couldn't be stored unmatched", () =>
    Effect.gen(function* () {
      const { build, file, holdings, matches, run } = world()
      yield* build(DAY, TRADES)
      yield* file("change-1", "BUMI", [[["buy", 10_000, 200, DAY]]])
      holdings.failBatch = (sql) =>
        sql.some((each) => each.startsWith("INSERT INTO inferred_broker_match"))
      assert.strictEqual((yield* run).failed, 1)
      assert.deepStrictEqual(matches(), [])

      holdings.failBatch = undefined
      yield* run
      assert.strictEqual(matches().length, 1)
    })
  )

  it.effect(
    "matches the newest days first, a bounded number a run, and tries a bounded number more",
    () =>
      Effect.gen(function* () {
        const { build, failing, file, run } = world()
        const days = Array.from({ length: DAYS_TRIED_PER_RUN + 5 }, (_, n) =>
          back(n)
        )
        for (const day of days) yield* build(day, TRADES)
        yield* file("change-1", "BUMI", [
          days.map((day) => ["buy", 10_000, 200, day] as const),
        ])
        assert.deepStrictEqual((yield* run).asked, days.slice(0, DAYS_PER_RUN))
        assert.deepStrictEqual((yield* run).asked, days.slice(DAYS_PER_RUN))
        assert.deepStrictEqual((yield* run).asked, [])

        // Ten that fail hold no older day off.
        yield* file(
          "change-1",
          "BUMI",
          [days.map((day) => ["buy", 10_000, 200, day] as const)],
          REREAD
        )
        for (const day of days.slice(0, 10)) failing.add(day)
        const past = yield* run
        assert.deepStrictEqual(past.asked, days.slice(0, DAYS_TRIED_PER_RUN))
        assert.strictEqual(past.matched, DAYS_PER_RUN)
      })
  )
})

// DAY is a Tuesday, so two trading days earlier is the Friday before.
const EARLIER = "2026-12-11"
// A day no broker fits a buy of 100 lots at 200 on.
const OTHERS: ReadonlyArray<Trade> = [["BUMI", "BB", "CC", 205, 300]]
const BUY = [[["buy", 10_000, 200, DAY]]] as const
const onEarlier = `change-1 1 buy ${DAY} named AA exact ${EARLIER} 100`
const noOne = `change-1 1 buy ${DAY} none`

describe("an ownership change no broker fits on its day", () => {
  it.effect(
    "is matched two trading days earlier, whose trades are read only for its stock",
    () =>
      Effect.gen(function* () {
        const { asks, build, file, matches, objects, run, trades } = world()
        yield* build(DAY, OTHERS)
        yield* build(EARLIER, TRADES)
        const answer = objects.get(EARLIER)!
        const stocks = new Set<string | null>()
        objects.set(EARLIER, (url) => {
          stocks.add(url.searchParams.get("codes"))
          return answer(url)
        })
        yield* file("change-1", "BUMI", BUY)
        yield* file("change-2", "TLKM", BUY)
        assert.deepStrictEqual(yield* run, {
          matched: 1,
          failed: 0,
          asked: [DAY, EARLIER],
        })
        assert.deepStrictEqual([...stocks], ["BUMI"])
        // A page of the filed day's one trade and three of the earlier's
        // five, each with the end.
        assert.strictEqual(asks.length, 6)
        assert.deepStrictEqual(matches(), [
          onEarlier,
          `change-2 1 buy ${DAY} none`,
        ])
        const friday = Date.parse(`${EARLIER}T02:00:00.000Z`)
        assert.deepStrictEqual(trades("change-1"), [
          [friday, 200, 60],
          [friday + 3_000, 200, 40],
        ])
        assert.deepStrictEqual((yield* run).asked, [])
      })
  )

  it.effect("counts the two days past a weekend and a holiday", () =>
    Effect.gen(function* () {
      const { build, file, matches, run } = world()
      // A Monday after two holidays, so the Tuesday before. The Wednesday
      // between isn't built, which counts all the same.
      yield* build("2026-12-28", OTHERS)
      yield* build("2026-12-22", TRADES)
      yield* file("change-1", "BUMI", [[["buy", 10_000, 200, "2026-12-28"]]])
      yield* run
      assert.deepStrictEqual(matches(), [
        "change-1 1 buy 2026-12-28 named AA exact 2026-12-22 100",
      ])
    })
  )

  for (const [what, day] of [
    ["one", "2026-12-14"],
    ["three", "2026-12-10"],
  ] as const)
    it.effect(`names no one by ${what} trading days earlier`, () =>
      Effect.gen(function* () {
        const { build, file, matches, run } = world()
        yield* build(DAY, OTHERS)
        yield* build(day, TRADES)
        yield* file("change-1", "BUMI", BUY)
        assert.deepStrictEqual((yield* run).asked, [DAY])
        assert.deepStrictEqual(matches(), [noOne])
      })
    )

  for (const [what, earlier] of [
    ["a fit by price", [["BUMI", "AA", "CC", 200, 150]]],
    [
      "two exact fits",
      [
        ["BUMI", "AA", "CC", 200, 100],
        ["BUMI", "BB", "CC", 200, 100],
      ],
    ],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<Trade>]>)
    it.effect(
      `names no one by ${what} there, and reads none of its trades`,
      () =>
        Effect.gen(function* () {
          const { build, file, matches, run } = world()
          yield* build(DAY, OTHERS)
          yield* build(EARLIER, earlier)
          yield* file("change-1", "BUMI", BUY)
          assert.deepStrictEqual((yield* run).asked, [DAY])
          assert.deepStrictEqual(matches(), [noOne])
        })
    )

  it.effect("is matched again once the earlier day is built, or rebuilt", () =>
    Effect.gen(function* () {
      const { build, file, matches, run, trades } = world()
      yield* build(DAY, OTHERS)
      yield* file("change-1", "BUMI", BUY)
      yield* run
      assert.deepStrictEqual(matches(), [noOne])
      assert.deepStrictEqual((yield* run).asked, [])

      yield* build(EARLIER, TRADES)
      yield* run
      assert.deepStrictEqual(matches(), [onEarlier])
      assert.deepStrictEqual((yield* run).asked, [])

      yield* build(EARLIER, OTHERS, REBUILT)
      yield* run
      assert.deepStrictEqual(matches(), [noOne])
      assert.deepStrictEqual(trades("change-1"), [])
      assert.deepStrictEqual((yield* run).asked, [])

      yield* build(
        EARLIER,
        [["BUMI", "DD", "CC", 200, 100]],
        "2026-12-23T08:00:00.000Z"
      )
      yield* run
      assert.deepStrictEqual(matches(), [
        `change-1 1 buy ${DAY} named DD exact ${EARLIER} 100`,
      ])
    })
  )

  it.effect("waits while its own day isn't built", () =>
    Effect.gen(function* () {
      const { build, file, matches, run } = world()
      yield* build(EARLIER, TRADES)
      yield* file("change-1", "BUMI", BUY)
      assert.deepStrictEqual((yield* run).asked, [])
      assert.deepStrictEqual(matches(), [])
    })
  )

  it.effect(
    "waits when the earlier day can't be read, the day's other ownership changes matched",
    () =>
      Effect.gen(function* () {
        const { build, failing, file, matches, run } = world()
        yield* build(DAY, OTHERS)
        yield* build(EARLIER, TRADES)
        yield* file("change-1", "BUMI", BUY)
        yield* file("change-2", "BUMI", [[["sell", 30_000, 205, DAY]]])
        const other = `change-2 1 sell ${DAY} named CC exact ${DAY} 300`
        failing.add(EARLIER)
        assert.strictEqual((yield* run).failed, 1)
        assert.deepStrictEqual(matches(), [other])

        failing.clear()
        assert.strictEqual((yield* run).failed, 0)
        assert.deepStrictEqual(matches(), [onEarlier, other])
      })
  )
})

describe("an ownership change one broker or several fit on its day", () => {
  for (const [what, trades, answer] of [
    ["one", [["BUMI", "EE", "CC", 200, 150]], `named EE price ${DAY} 150`],
    [
      "several",
      [
        ["BUMI", "EE", "CC", 200, 150],
        ["BUMI", "FF", "CC", 200, 150],
      ],
      "several",
    ],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<Trade>, string]>)
    it.effect(
      `stands with ${what}, whatever the earlier day holds or becomes`,
      () =>
        Effect.gen(function* () {
          const { build, file, matches, run } = world()
          yield* build(DAY, trades)
          yield* build(EARLIER, TRADES)
          yield* file("change-1", "BUMI", BUY)
          assert.deepStrictEqual((yield* run).asked, [DAY])
          assert.deepStrictEqual(matches(), [`change-1 1 buy ${DAY} ${answer}`])
          yield* build(EARLIER, TRADES, REBUILT)
          assert.deepStrictEqual((yield* run).asked, [])
        })
    )
})

describe("a day's step", () => {
  it.effect(
    "matches a day of more transactions than it reads at once over several runs, no side by a part of it",
    () =>
      Effect.gen(function* () {
        const { build, file, matches, run } = world()
        yield* build(DAY, TRADES)
        // The run's bound falls inside the last side it reads. A share each,
        // so a side cut short states less than AA's 100 lots.
        const side = Array.from(
          { length: 10_000 },
          () => ["buy", 1, 200, DAY] as const
        )
        yield* file("change-0", "BUMI", [side.slice(0, 5_000)])
        for (const name of ["change-1", "change-2", "change-3"])
          yield* file(name, "BUMI", [side])
        const named = (n: number) =>
          n === 0
            ? `change-0 1 buy ${DAY} named AA price ${DAY} 100`
            : `change-${n} 1 buy ${DAY} named AA exact ${DAY} 100`
        assert.strictEqual((yield* run).matched, 1)
        assert.deepStrictEqual(matches(), [0, 1].map(named))
        assert.strictEqual((yield* run).matched, 1)
        assert.deepStrictEqual(matches(), [0, 1, 2, 3].map(named))
        assert.strictEqual((yield* run).matched, 0)
      }),
    { timeout: 20_000 }
  )

  it.effect("counts what an attempt that failed stored too", () =>
    Effect.gen(function* () {
      const { asks, build, file, matches, objects, results, run } = world()
      yield* build(DAY, OTHERS)
      yield* build(EARLIER, TRADES)
      const answer = objects.get(EARLIER)!
      let refused = false
      objects.set(EARLIER, (url) => {
        if (refused) return answer(url)
        refused = true
        return Effect.succeed(new Response(null, { status: 500 }))
      })
      yield* file("change-1", "BUMI", BUY)
      yield* file("change-2", "BUMI", [
        [["sell", 30_000, 205, DAY]],
        [["sell", 90_000, 205, DAY]],
      ])
      assert.strictEqual((yield* run).failed, 0)
      assert.isTrue(refused)
      assert.include(asks, EARLIER)
      assert.strictEqual(matches().length, 3)
      assert.deepStrictEqual(results.get(`match:${DAY}`), {
        stocks: 1,
        named: 1,
        namedEarlier: 1,
        several: 0,
        none: 1,
      })
    })
  )
})

describe("an ownership change only a broker with missing trades could fit on its day", () => {
  for (const [what, seen, missing] of [
    [
      "one",
      [
        ["BUMI", "EE", "CC", 200, 95],
        ["BUMI", "EE", "CC", 205, 60],
      ],
      [["BUMI", "EE", "CC", 200, 5]],
    ],
    [
      "several",
      [
        ["BUMI", "EE", "CC", 205, 150],
        ["BUMI", "FF", "CC", 205, 150],
      ],
      [
        ["BUMI", "EE", "CC", 200, 100],
        ["BUMI", "FF", "CC", 200, 100],
      ],
    ],
  ] as ReadonlyArray<
    readonly [string, ReadonlyArray<Trade>, ReadonlyArray<Trade>]
  >)
    it.effect(
      `is named no broker with ${what}, though one fits the earlier day`,
      () =>
        Effect.gen(function* () {
          const { build, file, matches, objects, run } = world()
          // The totals count trades the day's tape lacks.
          yield* build(DAY, seen)
          const tape = objects.get(DAY)!
          yield* build(DAY, [...seen, ...missing])
          objects.set(DAY, tape)
          yield* build(EARLIER, TRADES)
          yield* file("change-1", "BUMI", BUY)
          assert.deepStrictEqual((yield* run).asked, [DAY])
          assert.deepStrictEqual(matches(), [`change-1 1 buy ${DAY} several`])
          // The earlier day's next build isn't tried either.
          yield* build(EARLIER, TRADES, REBUILT)
          assert.deepStrictEqual((yield* run).asked, [])
        })
    )
})

// The trading day the harness records.
const RECORDED = WibDate.make("2026-11-09")
const wib = (time: string) => DateTime.makeUnsafe(`${RECORDED}T${time}+07:00`)
const at = (time: string) =>
  TestClock.setTime(DateTime.toEpochMillis(wib(time)))

describe("a day the relay recorded", () => {
  it.effect(
    "is matched from its object with a walk-filled trade, and again from R2, which lacks that trade",
    () =>
      Effect.gen(function* () {
        const seeded = world()
        yield* at("09:01:10")
        const day = yield* tradingDay(
          memorySql(),
          [],
          seeded.brokerTotals.layer,
          {
            bucket: Effect.succeed(seeded.days.bucket),
            markCold: Effect.sync(() => void seeded.cold.add(RECORDED)),
          }
        )
        seeded.objects.set(RECORDED, (url) => day.codedTrades(url.searchParams))
        // Trade 3 is a hole a walk fills, 4 another stock's, 5 a negotiated
        // one.
        yield* day.trades([
          stockbitTrade({
            number: 1,
            time: "09:00:10.000",
            price: 23_000,
            lots: 10,
          }),
          stockbitTrade({
            number: 2,
            time: "09:00:20.000",
            price: 23_100,
            lots: 7,
          }),
          stockbitTrade({
            number: 4,
            time: "09:00:30.000",
            code: "BBCA",
            price: 8_000,
            lots: 9,
          }),
          stockbitTrade({
            number: 5,
            time: "09:00:40.000",
            price: 23_000,
            lots: 50,
            board: "NG",
          }),
        ])
        yield* at("17:00:00")
        yield* day.alarm
        yield* at("17:30:00")
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F CC D"],
            [2, "YP D CC D"],
            [
              3,
              "AK D CC D",
              {
                time: wib("09:00:25.000"),
                code: stockbitTrade({
                  number: 3,
                  time: "09:00:25.000",
                  price: 1,
                  lots: 1,
                }).code as never,
                price: 23_000,
                lots: 4,
                board: "RG",
                side: "buy",
              },
            ],
            [4, "AK D CC D"],
            [5, "AK D CC D"],
          ],
          5
        )
        yield* day.alarm
        const filed = [[["buy", 1_400, 23_000, RECORDED]]] as const
        yield* seeded.file("change-1", "UNTR", filed)
        assert.strictEqual((yield* seeded.run).matched, 1)
        const matched = [
          `change-1 1 buy ${RECORDED} named AK exact ${RECORDED} 14`,
        ]
        assert.deepStrictEqual(seeded.matches(), matched)
        const first = DateTime.toEpochMillis(wib("09:00:10.000"))
        assert.deepStrictEqual(seeded.trades("change-1"), [
          [first, 23_000, 10],
          [null, 23_000, 4],
        ])

        assert.isTrue(yield* day.movedToR2)
        yield* seeded.file("change-1", "UNTR", filed, REREAD)
        const again = yield* seeded.run
        assert.deepStrictEqual(again, { matched: 1, failed: 0, asked: [] })
        assert.deepStrictEqual(seeded.matches(), matched)
        assert.deepStrictEqual(seeded.trades("change-1"), [[first, 23_000, 10]])

        // An ownership change that states the settlement day is matched to it
        // there too.
        yield* seeded.build("2026-11-11", [])
        yield* seeded.file("change-2", "UNTR", [
          [["buy", 1_400, 23_000, "2026-11-11"]],
        ])
        yield* seeded.run
        assert.deepStrictEqual(seeded.matches(), [
          ...matched,
          `change-2 1 buy 2026-11-11 named AK exact ${RECORDED} 14`,
        ])
        assert.deepStrictEqual(seeded.trades("change-2"), [[first, 23_000, 10]])
      })
  )
})
