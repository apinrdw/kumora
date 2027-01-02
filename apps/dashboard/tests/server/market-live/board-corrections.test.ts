// Issue apinrdw/kumora#1223: Ajaib names no board, so a trade only Ajaib
// supplied counts as regular. Stockbit's walk after the close names it, and
// corrects the sealed day. Driven through the trading day's own interface: a
// day recorded while Stockbit was out, then the walk's batches.
import { assert, describe, it } from "@effect/vitest"
import {
  decodeRecordedBubbles,
  decodeRecordedTape,
  StockCode,
  WibDate,
  type TradeFields,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { readLatestDayClose } from "@/server/day-close/db"
import type { Sql } from "@/server/market-live/day-store"

import { memoryDayBucket } from "./memory-day-bucket"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db"
import { readBrokerTotals } from "../broker-totals/two-step-read"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"
import {
  ajaibTrade,
  stockbitTrade,
  sweepOf,
  tradingDay,
  withLines,
} from "./day-harness"
import { doubleField, messageField, stringField, varintField } from "./protobuf"
import { memorySql } from "./sql"

const DAY = WibDate.make("2026-11-09")
const UNTR = StockCode.make("UNTR")
const VKTR = StockCode.make("VKTR")
const wib = (time: string) => DateTime.makeUnsafe(`${DAY}T${time}+07:00`)
const at = (time: string) =>
  TestClock.setTime(DateTime.toEpochMillis(wib(time)))

type Day = Effect.Success<ReturnType<typeof tradingDay>>

// The walk's fields of a trade.
const fields = (
  time: string,
  price: number,
  lots: number,
  board: TradeFields["board"],
  side: TradeFields["side"],
  code = UNTR
): TradeFields => ({ time: wib(time), code, price, lots, board, side })

// The day's trades: Stockbit sends 1, then stops; Ajaib alone sends the rest.
// Trade 3 is a negotiated block and 5 a stock's only trade, negotiated too.
const recordDay = Effect.fnUntraced(function* (day: Day) {
  yield* at("09:10:00")
  yield* day.trades([
    stockbitTrade({
      number: 1,
      time: "09:10:00.000",
      price: 1_000,
      lots: 10,
      side: "buy",
    }),
  ])
  yield* TestClock.adjust("1 second")
  yield* day.ajaibTrades([
    ajaibTrade({
      number: 2,
      time: "09:10:01",
      price: 1_005,
      lots: 20,
      side: "buy",
    }),
    ajaibTrade({
      number: 3,
      time: "09:10:01",
      price: 1_300,
      lots: 500,
      side: "buy",
    }),
    ajaibTrade({
      number: 4,
      time: "09:10:02",
      price: 995,
      lots: 5,
      side: "sell",
    }),
    ajaibTrade({
      number: 5,
      time: "09:10:02",
      code: "VKTR",
      price: 900,
      lots: 300,
      side: "sell",
    }),
  ])
  yield* TestClock.adjust("2 minutes")
})

const sealed = Effect.fnUntraced(function* (
  dbs: {
    readonly sql?: Sql
    readonly totals?: ReturnType<typeof memoryBrokerTotalsDb>
    readonly closes?: ReturnType<typeof memoryDayCloseDb>
    readonly cold?: Parameters<typeof tradingDay>[3]
  } = {}
) {
  yield* at("09:10:00")
  const day = yield* tradingDay(
    dbs.sql ?? memorySql(),
    [],
    dbs.totals?.layer,
    dbs.cold,
    undefined,
    dbs.closes?.layer
  )
  yield* recordDay(day)
  yield* at("17:00:00")
  yield* day.alarm
  yield* at("17:30:00")
  return day
})

// Stockbit's walk of the day, in one batch.
const WALK = [
  [1, "AK F CC D", fields("09:10:00", 1_000, 10, "RG", "buy")],
  [2, "AK D YP D", fields("09:10:01", 1_005, 20, "RG", "buy")],
  [3, "PD F KZ D", fields("09:10:01", 1_300, 500, "NG", "buy")],
  [4, "AK D CC D", fields("09:10:02", 995, 5, "RG", "sell")],
  [5, "AK D CC D", fields("09:10:02", 900, 300, "NG", "sell", VKTR)],
] as const

const tapeOf = Effect.fnUntraced(function* (day: Day) {
  const response = yield* day.recorded({ _tag: "Tape", at: wib("16:00:00") })
  const { trades } = yield* decodeRecordedTape(
    yield* Effect.promise(() => response.text())
  )
  return trades.map(({ tradeNumber, board, side }) => [
    Number(tradeNumber),
    board,
    side,
  ])
})

const candleOf = Effect.fnUntraced(function* (day: Day, code: string) {
  const { answer } = yield* day.recordedCandles(code)
  return {
    candles: answer.candles.map(({ high, volume, value }) => ({
      high,
      volume,
      value,
    })),
    cells: (answer.footprints ?? []).flatMap((footprint) =>
      footprint.cells.map(({ price, buy, sell }) => [price, buy, sell])
    ),
  }
})

describe("Stockbit's walk of a sealed day", () => {
  it.effect("takes Ajaib's negotiated trades out of the regular figures", () =>
    Effect.gen(function* () {
      const day = yield* sealed()
      assert.deepStrictEqual((yield* candleOf(day, "UNTR")).candles, [
        { high: 1_300, volume: 535, value: 68_507_500 },
      ])
      yield* day.brokerCodes("Stockbit", WALK, 5)
      assert.deepStrictEqual(yield* tapeOf(day), [
        [1, "RG", "buy"],
        [2, "RG", "buy"],
        [3, "NG", "none"],
        [4, "RG", "sell"],
        [5, "NG", "none"],
      ])
      assert.deepStrictEqual(yield* candleOf(day, "UNTR"), {
        candles: [{ high: 1_005, volume: 35, value: 3_507_500 }],
        cells: [
          [995, 0, 5],
          [1_000, 10, 0],
          [1_005, 20, 0],
        ],
      })
    })
  )

  it.effect("corrects the sweeps, and the brokers behind them", () =>
    Effect.gen(function* () {
      const day = yield* sealed()
      // Ajaib's Done Details came first, so Stockbit's batch changes no codes.
      yield* day.brokerCodes(
        "Ajaib",
        WALK.map(([number, codes]) => [number, codes] as const)
      )
      const sweepsNow = Effect.gen(function* () {
        const { answer } = yield* day.recordedSweeps("UNTR")
        const brokers = yield* day.recordedSweepBrokers("UNTR")
        return {
          sweeps: answer.sweeps.map(sweepOf),
          brokers: brokers.answer.sweeps.map(({ firstTrade, pieces }) => [
            Number(firstTrade),
            pieces.map(({ aggressor, lots }) => [
              aggressor.map(({ code }) => code).join(),
              lots,
            ]),
          ]),
        }
      })
      assert.deepStrictEqual(yield* sweepsNow, {
        sweeps: [
          ["buy", "2026-11-09T02:10:00.000Z", 1_000, 1_000, 10, 1],
          ["buy", "2026-11-09T02:10:01.000Z", 1_005, 1_300, 520, 2],
          ["sell", "2026-11-09T02:10:02.000Z", 995, 995, 5, 1],
        ],
        brokers: [
          [1, [["AK", 10]]],
          [
            2,
            [
              ["AK", 20],
              ["PD", 500],
            ],
          ],
          [4, [["CC", 5]]],
        ],
      })
      yield* day.brokerCodes("Stockbit", WALK, 5)
      assert.deepStrictEqual(yield* sweepsNow, {
        sweeps: [
          ["buy", "2026-11-09T02:10:00.000Z", 1_000, 1_000, 10, 1],
          ["buy", "2026-11-09T02:10:01.000Z", 1_005, 1_005, 20, 1],
          ["sell", "2026-11-09T02:10:02.000Z", 995, 995, 5, 1],
        ],
        brokers: [
          [1, [["AK", 10]]],
          [2, [["AK", 20]]],
          [4, [["CC", 5]]],
        ],
      })
    })
  )

  it.effect("logs the sweep brokers it recomputes for the cost check", () =>
    withLines("Sweep brokers recomputed", (lines) =>
      Effect.gen(function* () {
        const day = yield* sealed()
        yield* day.brokerCodes(
          "Ajaib",
          WALK.map(([number, codes]) => [number, codes] as const)
        )
        const before = lines.length
        // The same codes: only the boards change.
        yield* day.brokerCodes("Stockbit", WALK, 5)
        assert.deepStrictEqual(
          lines
            .slice(before)
            .map(({ sweepBrokers, sweepBrokerMinutes }) => [
              sweepBrokers,
              sweepBrokerMinutes,
            ]),
          [[2, 1]]
        )
      })
    )
  )

  it.effect("leaves nothing of a stock whose only trade was negotiated", () =>
    Effect.gen(function* () {
      const day = yield* sealed()
      yield* day.brokerCodes(
        "Ajaib",
        WALK.map(([number, codes]) => [number, codes] as const)
      )
      assert.strictEqual((yield* candleOf(day, "VKTR")).candles.length, 1)
      yield* day.brokerCodes("Stockbit", WALK, 5)
      assert.deepStrictEqual(yield* candleOf(day, "VKTR"), {
        candles: [],
        cells: [],
      })
      assert.deepStrictEqual(
        (yield* day.recordedSweeps("VKTR")).answer.sweeps,
        []
      )
      assert.deepStrictEqual(
        (yield* day.recordedSweepBrokers("VKTR")).answer.sweeps,
        []
      )
    })
  )

  it.effect(
    "never changes a trade Stockbit supplied, nor by Ajaib's walk, nor another figure",
    () =>
      Effect.gen(function* () {
        const day = yield* sealed()
        const before = yield* tapeOf(day)
        // Stockbit's own trade 1 on another board, and 2 at another price,
        // lots and time on the same one.
        yield* day.brokerCodes("Stockbit", [
          [1, "AK F CC D", fields("09:10:00", 1_000, 10, "NG", "buy")],
          [2, "AK D YP D", fields("09:10:09", 2_000, 99, "RG", "sell")],
        ])
        yield* day.brokerCodes("Ajaib", [WALK[2]])
        assert.deepStrictEqual(yield* tapeOf(day), before)
        assert.deepStrictEqual((yield* candleOf(day, "UNTR")).candles, [
          { high: 1_300, volume: 535, value: 68_507_500 },
        ])
      })
  )

  it.effect("logs the trades whose other figures differ", () =>
    withLines("Ajaib's trades differ from Stockbit's walk", (lines) =>
      Effect.gen(function* () {
        const day = yield* sealed()
        yield* day.brokerCodes("Stockbit", [
          WALK[0],
          [2, "AK D YP D", fields("09:10:01", 1_005, 21, "RG", "buy")],
          // Ajaib's times are rounded to the second.
          [4, "AK D CC D", fields("09:10:01.400", 995, 5, "RG", "sell")],
        ])
        assert.deepStrictEqual(
          lines.map(({ trades, numbers }) => ({ trades, numbers })),
          [{ trades: 1, numbers: ["2"] }]
        )
      })
    )
  )

  it.effect("that began before the seal corrects the day at it", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const closes = memoryDayCloseDb()
      const day = yield* tradingDay(
        memorySql(),
        [],
        undefined,
        undefined,
        undefined,
        closes.layer
      )
      yield* recordDay(day)
      const before = yield* tapeOf(day)
      yield* at("16:59:00")
      yield* day.brokerCodes("Stockbit", WALK.slice(0, 3))
      assert.deepStrictEqual(yield* tapeOf(day), before)
      yield* at("17:00:00")
      yield* day.alarm
      assert.deepStrictEqual(yield* candleOf(day, "UNTR"), {
        candles: [{ high: 1_005, volume: 35, value: 3_507_500 }],
        cells: [
          [995, 0, 5],
          [1_000, 10, 0],
          [1_005, 20, 0],
        ],
      })
      const latest = yield* readLatestDayClose.pipe(
        Effect.provide(closes.layer)
      )
      assert.deepStrictEqual(
        latest?.closes.map(({ code, regularValue }) => [code, regularValue]),
        [
          ["UNTR", 3_507_500],
          ["VKTR", 27_000_000],
        ]
      )
    })
  )

  it.effect("leaves a day it already corrected as it is, sent again", () =>
    withLines("Boards corrected", (lines) =>
      Effect.gen(function* () {
        const day = yield* sealed()
        yield* day.brokerCodes("Stockbit", WALK, 5)
        yield* day.brokerCodes("Stockbit", WALK, 5)
        assert.deepStrictEqual(
          lines.map(({ trades, lots }) => ({ trades, lots })),
          [{ trades: 2, lots: 800 }]
        )
      })
    )
  )
})

describe("A batch as large as one can be", () => {
  // The most rows a batch holds (BATCH_ROWS), over a day longer than Vitest's
  // default allows.
  it.effect(
    "corrects every trade of one minute and of one a minute",
    () =>
      Effect.gen(function* () {
        const ROWS = 5_000
        const APART = 200
        yield* at("09:10:00")
        const day = yield* tradingDay()
        const clock = (number: number) => {
          const minute = number <= APART ? 10 + number : 10 + APART + 1
          return `${String(9 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00`
        }
        const numbers = Array.from({ length: ROWS }, (_, index) => index + 1)
        yield* day.ajaibTrades(
          numbers.map((number) =>
            ajaibTrade({
              number,
              time: clock(number),
              price: 1_000,
              lots: 1,
              side: "buy",
            })
          )
        )
        yield* TestClock.adjust("2 minutes")
        yield* at("17:00:00")
        yield* day.alarm
        assert.lengthOf((yield* candleOf(day, "UNTR")).candles, APART + 1)
        yield* day.brokerCodes(
          "Stockbit",
          numbers.map(
            (number) =>
              [
                number,
                "AK F CC D",
                fields(clock(number), 1_000, 1, "NG", "buy"),
              ] as const
          ),
          ROWS
        )
        assert.deepStrictEqual(yield* candleOf(day, "UNTR"), {
          candles: [],
          cells: [],
        })
      }),
    20_000
  )
})

describe("What a corrected day built from its trades", () => {
  it.effect("the Day close is written again without them", () =>
    Effect.gen(function* () {
      const closes = memoryDayCloseDb()
      const sql = memorySql()
      const first = yield* sealed({ sql, closes })
      const read = Effect.gen(function* () {
        const latest = yield* readLatestDayClose.pipe(
          Effect.provide(closes.layer)
        )
        return latest?.closes.map(({ code, high, regularValue }) => [
          code,
          high,
          regularValue,
        ])
      })
      assert.deepStrictEqual(yield* read, [
        ["UNTR", 1_300, 68_507_500],
        ["VKTR", 900, 27_000_000],
      ])
      yield* first.brokerCodes("Stockbit", WALK, 5)
      // The object dies before it stored the Day close's wake.
      sql.exec("DELETE FROM facts WHERE key = 'seal-wake'")
      yield* first.evicted
      const day = yield* tradingDay(
        sql,
        [],
        undefined,
        undefined,
        undefined,
        closes.layer
      )
      yield* at("17:35:00")
      yield* day.alarm
      assert.deepStrictEqual(yield* read, [["UNTR", 1_005, 3_507_500]])
    })
  )

  it.effect("the built broker totals leave them out", () =>
    Effect.gen(function* () {
      const totals = memoryBrokerTotalsDb()
      const day = yield* sealed({ totals })
      yield* day.brokerCodes(
        "Ajaib",
        WALK.map(([number, codes]) => [number, codes] as const),
        5
      )
      yield* day.alarm
      const volume = Effect.map(
        readBrokerTotals(UNTR, DAY, DAY).pipe(Effect.provide(totals.layer)),
        ({ candles }) => candles.map((candle) => candle.volume)
      )
      assert.deepStrictEqual(yield* volume, [535])
      yield* day.brokerCodes("Stockbit", WALK, 5)
      // One rebuild for a burst of corrections: 5 minutes after the last.
      yield* at("17:34:00")
      yield* day.alarm
      assert.deepStrictEqual(yield* volume, [535])
      yield* at("17:35:00")
      yield* day.alarmsDue()
      assert.deepStrictEqual(yield* volume, [35])
    })
  )

  it.effect("the page and the bubbles answer of that evening do too", () =>
    Effect.gen(function* () {
      const day = yield* sealed()
      const bubbles = Effect.gen(function* () {
        const response = yield* day.recorded({ _tag: "Bubbles" })
        const { codes } = yield* decodeRecordedBubbles(
          yield* Effect.promise(() => response.text())
        )
        return codes.map(({ code, day: [value] }) => [code, value])
      })
      assert.deepStrictEqual(yield* bubbles, [
        ["UNTR", 68_507_500],
        ["VKTR", 27_000_000],
      ])
      yield* day.brokerCodes("Stockbit", WALK, 5)
      assert.deepStrictEqual(yield* bubbles, [["UNTR", 3_507_500]])
      const page = yield* day.viewer("UNTR")
      const [snapshot] = yield* page.received
      if (snapshot?._tag !== "Snapshot") return yield* Effect.die("No snapshot")
      assert.deepStrictEqual(
        snapshot.tape.map(({ board }) => board),
        ["RG", "RG", "NG", "RG", "NG"]
      )
    })
  )
})

describe("A page opened that evening", () => {
  it.effect("reads the Day state a restarted object would give", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const sql = memorySql()
      const day = yield* tradingDay(sql)
      // Stockbit's last price before it stops, in the trades' minute.
      yield* day.frames([
        Uint8Array.from(
          messageField(9, [
            ...stringField(1, "UNTR"),
            ...doubleField(2, 1_000),
            // Shares: 10 lots.
            ...doubleField(3, 1_000),
            ...doubleField(7, 1),
            ...stringField(11, `${DAY}T09:10:00+07:00`),
            ...doubleField(14, 1_000_000),
            ...varintField(23, 1),
          ])
        ),
      ])
      yield* recordDay(day)
      yield* at("17:00:00")
      yield* day.alarm
      yield* at("17:30:00")
      const stateOf = Effect.fnUntraced(function* (opened: Day) {
        const page = yield* opened.viewer("UNTR")
        const [snapshot] = yield* page.received
        yield* opened.left(page)
        const state = snapshot?.dayStates?.[0]
        return [state?.high, state?.volume, state?.value]
      })
      assert.deepStrictEqual(yield* stateOf(day), [1_300, 535, 68_507_500])
      yield* day.brokerCodes("Stockbit", WALK, 5)
      const corrected = yield* stateOf(day)
      assert.deepStrictEqual(corrected, [1_005, 35, 3_507_500])
      yield* day.evicted
      assert.deepStrictEqual(yield* stateOf(yield* tradingDay(sql)), corrected)
    })
  )

  it.effect("no longer sees the sweep a negotiated trade made stand out", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const day = yield* tradingDay()
      // Enough sweeps for a side to be judged by.
      yield* day.trades(
        Array.from({ length: 120 }, (_, index) =>
          stockbitTrade({
            number: index + 1,
            time: `09:0${7 + Math.floor(index / 60)}:${String(index % 60).padStart(2, "0")}.000`,
            price: 1_000,
            lots: 1,
            side: "buy",
          })
        )
      )
      yield* TestClock.adjust("1 second")
      yield* day.ajaibTrades([
        ajaibTrade({
          number: 121,
          time: "09:10:01",
          price: 1_300,
          lots: 5_000,
          side: "buy",
        }),
        ajaibTrade({
          number: 122,
          time: "09:10:02",
          price: 1_000,
          lots: 1,
          side: "buy",
        }),
      ])
      yield* TestClock.adjust("2 minutes")
      yield* at("17:00:00")
      yield* day.alarm
      const marked = Effect.gen(function* () {
        const page = yield* day.viewer("UNTR")
        const [snapshot] = yield* page.received
        yield* day.left(page)
        if (snapshot?._tag !== "Snapshot")
          return yield* Effect.die("No snapshot")
        return {
          standouts: (snapshot.standoutSweeps ?? []).flatMap(({ sweep }) =>
            // The one-lot sweeps around it stand out for want of bigger ones.
            sweep.lots > 1 ? [Number(sweep.firstTrade)] : []
          ),
          alerts: (snapshot.sweepAlerts ?? []).map(({ tradeNumbers }) =>
            tradeNumbers.map(Number)
          ),
        }
      })
      assert.deepStrictEqual(yield* marked, {
        standouts: [121],
        alerts: [[121]],
      })
      yield* day.brokerCodes("Stockbit", [
        [121, "PD F KZ D", fields("09:10:01", 1_300, 5_000, "NG", "buy")],
      ])
      assert.deepStrictEqual(yield* marked, { standouts: [], alerts: [] })
    })
  )
})

describe("A sealed day a walk may still correct", () => {
  const caches = Effect.fnUntraced(function* (day: Day) {
    const tape = yield* day.recorded({ _tag: "Tape", at: wib("16:00:00") })
    const gaps = yield* day.recorded({ _tag: "Gaps" })
    return [
      tape.headers.get("Cache-Control"),
      (yield* day.recordedCandles("UNTR")).cacheControl,
      (yield* day.recordedSweeps("UNTR")).cacheControl,
      gaps.headers.get("Cache-Control"),
    ]
  })
  const MINUTE = "private, max-age=60"
  const FOR_GOOD = "private, max-age=31536000, immutable"

  it.effect("has its trades' answers kept a minute, then for good", () =>
    Effect.gen(function* () {
      const day = yield* sealed()
      assert.deepStrictEqual(yield* caches(day), [
        MINUTE,
        MINUTE,
        MINUTE,
        FOR_GOOD,
      ])
      // With no cold storage, a day takes a walk's batches while in the window.
      yield* TestClock.setTime(Date.parse("2026-11-24T00:00:00+07:00"))
      assert.deepStrictEqual(yield* caches(day), [
        FOR_GOOD,
        FOR_GOOD,
        FOR_GOOD,
        FOR_GOOD,
      ])
      const kept = yield* tapeOf(day)
      yield* day.brokerCodes("Stockbit", WALK, 5)
      assert.deepStrictEqual(yield* tapeOf(day), kept)
    })
  )

  it.effect("moves to R2 only once its Day close is written again", () =>
    Effect.gen(function* () {
      const closes = memoryDayCloseDb()
      const totals = memoryBrokerTotalsDb()
      const days = memoryDayBucket()
      const day = yield* sealed({
        closes,
        totals,
        cold: { bucket: Effect.succeed(days.bucket), markCold: Effect.void },
      })
      const dueAlarms = Effect.gen(function* () {
        for (let run = 0; run < 20 && !(yield* day.emptied); run++) {
          const due = day.alarms.at(-1)
          if (
            due === undefined ||
            DateTime.isGreaterThan(due, yield* DateTime.now)
          )
            return
          yield* day.alarm
        }
      })
      yield* day.brokerCodes(
        "Ajaib",
        WALK.map(([number, codes]) => [number, codes] as const),
        5
      )
      yield* dueAlarms
      // The day is due to move at midnight; its last correction comes just
      // before.
      yield* at("23:58:00")
      yield* day.brokerCodes("Stockbit", WALK, 5)
      yield* TestClock.setTime(Date.parse("2026-11-10T00:00:00+07:00"))
      yield* dueAlarms
      assert.isFalse(yield* day.emptied)
      yield* TestClock.setTime(Date.parse("2026-11-10T00:03:00+07:00"))
      yield* dueAlarms
      assert.isTrue(yield* day.emptied)
      const latest = yield* readLatestDayClose.pipe(
        Effect.provide(closes.layer)
      )
      assert.deepStrictEqual(
        latest?.closes.map(({ code, regularValue }) => [code, regularValue]),
        [["UNTR", 3_507_500]]
      )
    })
  )

  it.effect(
    "past the window with no broker totals, moves once its Day close is written",
    () =>
      Effect.gen(function* () {
        const closes = memoryDayCloseDb()
        const days = memoryDayBucket()
        const day = yield* sealed({
          closes,
          cold: { bucket: Effect.succeed(days.bucket), markCold: Effect.void },
        })
        yield* TestClock.setTime(Date.parse("2026-11-24T00:00:00+07:00"))
        yield* day.brokerCodes("Stockbit", WALK)
        yield* day.alarm
        assert.isFalse(yield* day.move)
        yield* TestClock.setTime(Date.parse("2026-11-24T00:05:00+07:00"))
        for (let run = 0; run < 20 && !(yield* day.emptied); run++)
          yield* day.alarm
        assert.isTrue(yield* day.emptied)
        const latest = yield* readLatestDayClose.pipe(
          Effect.provide(closes.layer)
        )
        assert.deepStrictEqual(
          latest?.closes.map(({ code }) => code),
          [UNTR]
        )
      })
  )

  it.effect(
    "gets a trade the walk puts on the regular board, its side too",
    () =>
      Effect.gen(function* () {
        yield* at("09:10:00")
        const day = yield* tradingDay()
        // More lots than one regular order may hold: taken as negotiated.
        yield* day.ajaibTrades([
          ajaibTrade({
            number: 1,
            time: "09:10:00",
            price: 1_000,
            lots: 60_000,
            side: "buy",
          }),
        ])
        yield* TestClock.adjust("2 minutes")
        yield* at("17:00:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* tapeOf(day), [[1, "NG", "none"]])
        yield* day.brokerCodes("Stockbit", [
          [1, "AK F CC D", fields("09:10:00", 1_000, 60_000, "RG", "buy")],
        ])
        assert.deepStrictEqual(yield* tapeOf(day), [[1, "RG", "buy"]])
        assert.deepStrictEqual((yield* candleOf(day, "UNTR")).cells, [
          [1_000, 60_000, 0],
        ])
      })
  )
})
