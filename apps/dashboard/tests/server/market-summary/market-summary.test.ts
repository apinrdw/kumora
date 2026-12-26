// Market Summary's read (spec apinrdw/kumora#1045): which day it shows, and
// each part's state, from the Day closes a memory DayCloseDb holds.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Layer } from "effect"

import type { DayClose, SummaryParts } from "@/lib/market-summary"
import { writeBuiltDay } from "@/server/broker-totals/db"
import { writeDayClose } from "@/server/day-close/db"
import { marketSummaryRead } from "@/server/market-summary/market-summary"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

// Each trading day's object, answering Market Summary's ask whether its day
// is unbuildable with `unbuildable`, or failing; `asked` lists each ask.
const tradingDays = (unbuildable: boolean | "fails") => {
  const asked: Array<string> = []
  const layer = Layer.succeed(WorkerEnv)({
    TRADING_DAY: {
      getByName: (day: string) => ({
        fetch: (url: URL) => {
          asked.push(`${day} ${url.pathname}`)
          return Effect.runPromise(
            unbuildable === "fails"
              ? Effect.fail(new Error("Object reset"))
              : Effect.succeed(Response.json({ unbuildable }))
          )
        },
      }),
    },
  } as unknown as WorkerEnv["Service"])
  return { asked, layer }
}

// A memory DayCloseDb, beside the HoldingsDb whose stock_sector the
// sectors part reads, the BrokerTotalsDb Foreign flow reads, and the trading
// days' objects (`tradingDays`), each day unbuildable by default.
const memoryDbs = (unbuildable: boolean | "fails" = true) => {
  const db = memoryDayCloseDb()
  const holdings = memoryHoldingsDb()
  const brokerTotals = memoryBrokerTotalsDb()
  const days = tradingDays(unbuildable)
  return {
    holdings,
    asked: days.asked,
    layer: Layer.mergeAll(
      db.layer,
      holdings.layer,
      brokerTotals.layer,
      days.layer
    ),
  }
}

const FRIDAY = WibDate.make("2026-11-06")
const MONDAY = WibDate.make("2026-11-09")

const wib = (day: string, time: string) =>
  DateTime.makeUnsafe(`${day}T${time}+07:00`)

const close = (
  code: string,
  last: number,
  previousClose: number
): DayClose => ({
  code: StockCode.make(code),
  last,
  previousClose,
  open: previousClose,
  high: Math.max(last, previousClose),
  low: Math.min(last, previousClose),
  value: 2e9,
  volume: 1_000,
  frequency: 50,
  regularValue: 2e9,
})

// A code as a ranked list holds it, with `close`'s figures.
const ranked = (code: string, last: number, changePercent: number) => ({
  code: StockCode.make(code),
  last,
  changePercent,
  value: 2e9,
  volume: 1_000,
  frequency: 50,
})

// Every code ties under each ranking, so Most active lists them A to Z.
const activeOrder = [
  ranked("ASII", 5_000, 0),
  ranked("BBCA", 8_100, 1.25),
  ranked("BBRI", 4_200, 5),
  ranked("TLKM", 2_850, -5),
]

const sealed = (
  day: WibDate,
  ihsgClose: number,
  closes: ReadonlyArray<DayClose>
) => writeDayClose({ day, ihsgClose, closes })

describe("Market Summary's day", () => {
  it.effect(
    "with no Day close yet, says the first summary comes after the next close",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide(db.layer)
        )
        assert.strictEqual(summary._tag, "NoDayClose")
      })
  )

  it.effect(
    "before today's seal, shows the trading day before and notes today's comes after the close",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        yield* sealed(WibDate.make("2026-11-05"), 7_000, []).pipe(
          Effect.provide(db.layer)
        )
        yield* sealed(FRIDAY, 7_070, [
          close("BBCA", 8_100, 8_000),
          close("TLKM", 2_850, 3_000),
          close("ASII", 5_000, 5_000),
          close("BBRI", 4_200, 4_000),
        ]).pipe(Effect.provide(db.layer))
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide(db.layer)
        )
        assert.deepStrictEqual(summary, {
          _tag: "Day",
          day: FRIDAY,
          totalValue: 8e9,
          todayPending: true,
          // Until 17:01 WIB, when today's Day close has landed.
          refreshIn: 7 * 3_600_000 + 60_000,
          parts: {
            ihsg: {
              state: "ready",
              value: { close: 7_070, change: 70, changePercent: 1 },
            },
            breadth: {
              state: "ready",
              value: { up: 2, down: 1, unchanged: 1 },
            },
            gainersAndLosers: {
              state: "ready",
              value: {
                gainers: [
                  ranked("BBRI", 4_200, 5),
                  ranked("BBCA", 8_100, 1.25),
                ],
                losers: [ranked("TLKM", 2_850, -5)],
              },
            },
            mostActive: {
              state: "ready",
              value: {
                value: activeOrder,
                volume: activeOrder,
                frequency: activeOrder,
              },
            },
            sectors: {
              state: "ready",
              value: [
                {
                  sector: "Unclassified",
                  change: 0.3125,
                  value: 8e9,
                  breadth: { up: 2, down: 1, unchanged: 1 },
                },
              ],
            },
            // Friday is unbuilt, the reconcile passed it at 18:00 WIB, and
            // its object says it is unbuildable.
            foreignFlow: { state: "unavailable" },
            topBrokers: { state: "unavailable" },
          },
        })
      })
  )

  it.effect("after today's seal, shows today", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
        Effect.provide(db.layer)
      )
      yield* sealed(MONDAY, 6_930, [close("BBCA", 7_900, 8_000)]).pipe(
        Effect.provide(db.layer)
      )
      const summary = yield* marketSummaryRead(wib(MONDAY, "17:01:30")).pipe(
        Effect.provide(db.layer)
      )
      assert.strictEqual(summary._tag === "Day" && summary.day, MONDAY)
      assert.strictEqual(summary._tag === "Day" && summary.todayPending, false)
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.breadth, {
        state: "ready",
        value: { up: 0, down: 1, unchanged: 0 },
      })
    })
  )

  it.effect(
    "on a weekend, shows the last trading day with no note about today",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
          Effect.provide(db.layer)
        )
        const summary = yield* marketSummaryRead(
          wib("2026-11-07", "10:00:00")
        ).pipe(Effect.provide(db.layer))
        assert.strictEqual(summary._tag === "Day" && summary.day, FRIDAY)
        assert.strictEqual(
          summary._tag === "Day" && summary.todayPending,
          false
        )
      })
  )

  it.effect("IHSG is unavailable for a day that kept no IHSG close", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      yield* writeDayClose({
        day: FRIDAY,
        ihsgClose: undefined,
        closes: [close("BBCA", 8_000, 7_900)],
      }).pipe(Effect.provide(db.layer))
      const summary = yield* marketSummaryRead(
        wib("2026-11-07", "10:00:00")
      ).pipe(Effect.provide(db.layer))
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.ihsg, {
        state: "unavailable",
      })
    })
  )
})

describe("Market Summary's sectors", () => {
  it.effect("groups the day's codes by their stock_sector sector", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      const sector = db.holdings.database.prepare(
        "INSERT INTO stock_sector VALUES (?, ?, 'sub', 'industry', 'sub industry', '2026-11-05T15:00:00.000Z')"
      )
      sector.run("BBCA", "Financials")
      sector.run("BBRI", "Financials")
      sector.run("ADRO", "Energy")
      yield* sealed(FRIDAY, 7_000, [
        close("BBCA", 8_100, 8_000),
        close("BBRI", 3_900, 4_000),
        close("ADRO", 2_100, 2_000),
        close("GOTO", 55, 50),
      ]).pipe(Effect.provide(db.layer))
      const summary = yield* marketSummaryRead(
        wib("2026-11-07", "10:00:00")
      ).pipe(Effect.provide(db.layer))
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.sectors, {
        state: "ready",
        value: [
          {
            sector: "Energy",
            change: 5,
            value: 2e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
          {
            sector: "Financials",
            change: -0.625,
            value: 4e9,
            breadth: { up: 1, down: 1, unchanged: 0 },
          },
          {
            sector: "Unclassified",
            change: 10,
            value: 2e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
        ],
      })
    })
  )
})

// One broker's day in one code, values in rupiah.
const total = (
  code: string,
  broker: string,
  investorType: "D" | "F",
  buyValue: number,
  sellValue: number
) => ({
  code: StockCode.make(code),
  broker: BrokerCode.make(broker),
  investorType,
  buyLots: buyValue / 100_000,
  buyValue,
  sellLots: sellValue / 100_000,
  sellValue,
  buyFreq: 1,
  sellFreq: 1,
})

// Monday's Day close, and a broker totals DB with `built` days built; each
// day's object says whether it is `unbuildable`.
const mondaySealed = Effect.fnUntraced(function* (
  built: ReadonlyArray<WibDate>,
  unbuildable: boolean | "fails" = true
) {
  const db = memoryDbs(unbuildable)
  yield* sealed(MONDAY, 7_000, [close("BBCA", 8_100, 8_000)]).pipe(
    Effect.provide(db.layer)
  )
  for (const day of built)
    yield* writeBuiltDay(
      day,
      {
        totals: [
          total("BBCA", "AK", "F", 9e9, 1e9),
          total("BBCA", "YP", "F", 1e9, 2e9),
          total("BBCA", "YP", "D", 5e9, 5e9),
          total("TLKM", "AK", "F", 1e9, 4e9),
        ],
        candles: [],
        missingTrades: 0,
      },
      1,
      wib(day, "17:05:00")
    ).pipe(Effect.provide(db.layer))
  return db
})

// Monday's `key` part, read at `time` WIB.
const partAt = <K extends keyof SummaryParts>(
  key: K,
  time: string,
  db: ReturnType<typeof memoryDbs>
) =>
  marketSummaryRead(wib(MONDAY, time)).pipe(
    Effect.provide(db.layer),
    Effect.map((summary) =>
      summary._tag === "Day" ? summary.parts[key] : undefined
    )
  )

describe("Market Summary's Foreign flow", () => {
  it.effect("on a built day, sums the day's foreign rows", () =>
    Effect.gen(function* () {
      const db = yield* mondaySealed([FRIDAY, MONDAY])
      assert.deepStrictEqual(yield* partAt("foreignFlow", "17:30:00", db), {
        state: "ready",
        value: {
          buy: 11e9,
          sell: 7e9,
          net: 4e9,
          // Rp18 B of the Rp28 B bought plus sold.
          share: 18 / 28,
          netBuys: [{ code: StockCode.make("BBCA"), net: 7e9 }],
          netSells: [{ code: StockCode.make("TLKM"), net: -3e9 }],
          // Of the codes traded, the one Monday's Day close lists.
          nets: { [StockCode.make("BBCA")]: 7e9 },
        },
      })
    })
  )

  it.effect("on a sealed day not built yet, is building", () =>
    Effect.gen(function* () {
      const db = yield* mondaySealed([FRIDAY])
      assert.deepStrictEqual(yield* partAt("foreignFlow", "17:30:00", db), {
        state: "building",
      })
    })
  )

  it.effect(
    "on a day the reconcile passed at 18:00 WIB unbuilt, is unavailable once its object says it is unbuildable",
    () =>
      Effect.gen(function* () {
        const db = yield* mondaySealed([FRIDAY])
        assert.deepStrictEqual(yield* partAt("foreignFlow", "18:00:00", db), {
          state: "unavailable",
        })
        // Once for both broker parts.
        assert.deepStrictEqual(db.asked, [`${MONDAY} /unbuildable`])
      })
  )

  it.effect(
    "on a day the reconcile passed unbuilt that can still build, is building",
    () =>
      Effect.gen(function* () {
        const db = yield* mondaySealed([FRIDAY], false)
        assert.deepStrictEqual(yield* partAt("foreignFlow", "18:30:00", db), {
          state: "building",
        })
      })
  )

  it.effect(
    "on a day the reconcile passed unbuilt whose object can't answer, is building",
    () =>
      Effect.gen(function* () {
        const db = yield* mondaySealed([FRIDAY], "fails")
        assert.deepStrictEqual(yield* partAt("foreignFlow", "18:30:00", db), {
          state: "building",
        })
      })
  )

  it.effect(
    "asks the day's object only past the reconcile, while the day is unbuilt",
    () =>
      Effect.gen(function* () {
        const unbuilt = yield* mondaySealed([FRIDAY])
        yield* partAt("foreignFlow", "17:59:59", unbuilt)
        assert.deepStrictEqual(unbuilt.asked, [])
        const built = yield* mondaySealed([MONDAY])
        yield* partAt("foreignFlow", "18:30:00", built)
        assert.deepStrictEqual(built.asked, [])
      })
  )
})

describe("Market Summary's Top brokers", () => {
  it.effect(
    "on a built day, ranks the day's brokers over every code, D and F apart",
    () =>
      Effect.gen(function* () {
        const db = yield* mondaySealed([FRIDAY, MONDAY])
        assert.deepStrictEqual(yield* partAt("topBrokers", "17:30:00", db), {
          state: "ready",
          value: [
            {
              broker: BrokerCode.make("AK"),
              buy: { domestic: 0, foreign: 10e9 },
              sell: { domestic: 0, foreign: 5e9 },
              net: { domestic: 0, foreign: 5e9 },
            },
            {
              broker: BrokerCode.make("YP"),
              buy: { domestic: 5e9, foreign: 1e9 },
              sell: { domestic: 5e9, foreign: 2e9 },
              net: { domestic: 0, foreign: -1e9 },
            },
          ],
        })
      })
  )

  it.effect("on a sealed day not built yet, is building", () =>
    Effect.gen(function* () {
      const db = yield* mondaySealed([FRIDAY])
      assert.deepStrictEqual(yield* partAt("topBrokers", "17:30:00", db), {
        state: "building",
      })
    })
  )

  it.effect(
    "on a day the reconcile passed at 18:00 WIB unbuilt, is unavailable",
    () =>
      Effect.gen(function* () {
        const db = yield* mondaySealed([FRIDAY])
        assert.deepStrictEqual(yield* partAt("topBrokers", "18:00:00", db), {
          state: "unavailable",
        })
      })
  )
})

describe("Market Summary's next read", () => {
  // Monday's summary read at `time` WIB.
  const refreshAt = (time: string, built: ReadonlyArray<WibDate>) =>
    Effect.flatMap(mondaySealed(built), (db) =>
      marketSummaryRead(wib(MONDAY, time)).pipe(
        Effect.provide(db.layer),
        Effect.map((summary) => summary.refreshIn)
      )
    )

  it.effect("with every part ready, comes a minute past the next seal", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refreshAt("17:30:00", [MONDAY]),
        23 * 3_600_000 + 31 * 60_000
      )
    })
  )

  it.effect("while broker totals build, comes five minutes later", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* refreshAt("17:30:00", []), 5 * 60_000)
    })
  )

  it.effect(
    "while broker totals build, comes a minute past the reconcile when that is sooner",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* refreshAt("17:58:00", []), 3 * 60_000)
      })
  )
})
