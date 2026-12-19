// Market Summary's read (spec apinrdw/kumora#1045): which day it shows, and
// each part's state, from the Day closes a memory DayCloseDb holds.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import type { DayClose } from "@/lib/market-summary"
import { type BrokerTotalsDb, writeBuiltDay } from "@/server/broker-totals/db"
import { type DayCloseDb, writeDayClose } from "@/server/day-close/db"
import { marketSummaryRead } from "@/server/market-summary/market-summary"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"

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
        const db = memoryDayCloseDb()
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide([db.layer, memoryBrokerTotalsDb().layer])
        )
        assert.strictEqual(summary._tag, "NoDayClose")
      })
  )

  it.effect(
    "before today's seal, shows the trading day before and notes today's comes after the close",
    () =>
      Effect.gen(function* () {
        const db = memoryDayCloseDb()
        yield* sealed(WibDate.make("2026-11-05"), 7_000, []).pipe(
          Effect.provide(db.layer)
        )
        yield* sealed(FRIDAY, 7_070, [
          close("BBCA", 8_100, 8_000),
          close("TLKM", 2_900, 3_000),
          close("ASII", 5_000, 5_000),
          close("BBRI", 4_200, 4_000),
        ]).pipe(Effect.provide(db.layer))
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide([db.layer, memoryBrokerTotalsDb().layer])
        )
        assert.deepStrictEqual(summary, {
          _tag: "Day",
          day: FRIDAY,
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
            // Friday is unbuilt, and the reconcile passed it at 18:00 WIB.
            foreignFlow: { state: "unavailable" },
          },
        })
      })
  )

  it.effect("after today's seal, shows today", () =>
    Effect.gen(function* () {
      const db = memoryDayCloseDb()
      yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
        Effect.provide(db.layer)
      )
      yield* sealed(MONDAY, 6_930, [close("BBCA", 7_900, 8_000)]).pipe(
        Effect.provide(db.layer)
      )
      const summary = yield* marketSummaryRead(wib(MONDAY, "17:01:30")).pipe(
        Effect.provide([db.layer, memoryBrokerTotalsDb().layer])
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
        const db = memoryDayCloseDb()
        yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
          Effect.provide(db.layer)
        )
        const summary = yield* marketSummaryRead(
          wib("2026-11-07", "10:00:00")
        ).pipe(Effect.provide([db.layer, memoryBrokerTotalsDb().layer]))
        assert.strictEqual(summary._tag === "Day" && summary.day, FRIDAY)
        assert.strictEqual(
          summary._tag === "Day" && summary.todayPending,
          false
        )
      })
  )

  it.effect("IHSG is unavailable for a day that kept no IHSG close", () =>
    Effect.gen(function* () {
      const db = memoryDayCloseDb()
      yield* writeDayClose({
        day: FRIDAY,
        ihsgClose: undefined,
        closes: [close("BBCA", 8_000, 7_900)],
      }).pipe(Effect.provide(db.layer))
      const summary = yield* marketSummaryRead(
        wib("2026-11-07", "10:00:00")
      ).pipe(Effect.provide([db.layer, memoryBrokerTotalsDb().layer]))
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.ihsg, {
        state: "unavailable",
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

// Monday's Day close, and a broker totals DB with `built` days built.
const mondaySealed = Effect.fnUntraced(function* (
  built: ReadonlyArray<WibDate>
) {
  const dayClose = memoryDayCloseDb()
  const brokerTotals = memoryBrokerTotalsDb()
  yield* sealed(MONDAY, 7_000, [close("BBCA", 8_100, 8_000)]).pipe(
    Effect.provide(dayClose.layer)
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
    ).pipe(Effect.provide(brokerTotals.layer))
  return Layer.merge(dayClose.layer, brokerTotals.layer)
})

const foreignFlowAt = (
  time: string,
  layers: Layer.Layer<DayCloseDb | BrokerTotalsDb>
) =>
  marketSummaryRead(wib(MONDAY, time)).pipe(
    Effect.provide(layers),
    Effect.map((summary) =>
      summary._tag === "Day" ? summary.parts.foreignFlow : undefined
    )
  )

describe("Market Summary's Foreign flow", () => {
  it.effect("on a built day, sums the day's foreign rows", () =>
    Effect.gen(function* () {
      const layers = yield* mondaySealed([FRIDAY, MONDAY])
      assert.deepStrictEqual(yield* foreignFlowAt("17:30:00", layers), {
        state: "ready",
        value: {
          buy: 11e9,
          sell: 7e9,
          net: 4e9,
          netBuys: [
            { code: StockCode.make("BBCA"), buy: 10e9, sell: 3e9, net: 7e9 },
          ],
          netSells: [
            { code: StockCode.make("TLKM"), buy: 1e9, sell: 4e9, net: -3e9 },
          ],
        },
      })
    })
  )

  it.effect("on a sealed day not built yet, is building", () =>
    Effect.gen(function* () {
      const layers = yield* mondaySealed([FRIDAY])
      assert.deepStrictEqual(yield* foreignFlowAt("17:30:00", layers), {
        state: "building",
      })
    })
  )

  it.effect(
    "on a day the reconcile passed at 18:00 WIB unbuilt, is unavailable",
    () =>
      Effect.gen(function* () {
        const layers = yield* mondaySealed([FRIDAY])
        assert.deepStrictEqual(yield* foreignFlowAt("18:00:00", layers), {
          state: "unavailable",
        })
      })
  )
})
