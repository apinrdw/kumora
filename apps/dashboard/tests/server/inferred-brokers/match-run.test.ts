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
    "reads a day's trades once however many filings name it, and nothing the next time",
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
        const { build, failing, file, matches, run } = world()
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

        failing.clear()
        assert.deepStrictEqual((yield* run).asked, [DAY])
        assert.strictEqual(matches().length, 2)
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
        const filing = [[["buy", 1_400, 23_000, RECORDED]]] as const
        yield* seeded.file("change-1", "UNTR", filing)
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
        yield* seeded.file("change-1", "UNTR", filing, REREAD)
        const again = yield* seeded.run
        assert.deepStrictEqual(again, { matched: 1, failed: 0, asked: [] })
        assert.deepStrictEqual(seeded.matches(), matched)
        assert.deepStrictEqual(seeded.trades("change-1"), [[first, 23_000, 10]])
      })
  )
})
