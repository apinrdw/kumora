import { describe, expect, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { headerQuote, rangeQuote } from "@/lib/broker-inventory"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

// A read over `days` with one candle per [axis day, open, close]; the days
// without a candle are gaps.
const read = (
  days: ReadonlyArray<string>,
  candles: ReadonlyArray<readonly [day: number, open: number, close: number]>
): BrokerInventoryRead => ({
  from: WibDate.make(days[0] ?? "2026-11-02"),
  to: WibDate.make(days.at(-1) ?? "2026-11-02"),
  earliest: WibDate.make(days[0] ?? "2026-11-02"),
  pending: undefined,
  days: days.map((day) => WibDate.make(day)),
  built: days.map((_, k) => candles.some(([day]) => day === k)),
  missingTrades: days.map(() => 0),
  candles: {
    day: candles.map(([day]) => day),
    open: candles.map(([, open]) => open),
    high: candles.map(([, open, close]) => Math.max(open, close)),
    low: candles.map(([, open, close]) => Math.min(open, close)),
    close: candles.map(([, , close]) => close),
    volume: candles.map(() => 0),
    value: candles.map(() => 0),
    trades: candles.map(() => 0),
  },
  brokers: [],
  totals: {
    day: [],
    broker: [],
    investorType: [],
    buyLots: [],
    buyValue: [],
    sellLots: [],
    sellValue: [],
    buyFreq: [],
    sellFreq: [],
  },
  averageFactor: days.map(() => 1),
  exDates: [],
})

const WEEK = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
]

describe("rangeQuote", () => {
  it.effect(
    "is the Range's last close and its change from the first open, in %",
    () =>
      Effect.gen(function* () {
        const quote = yield* rangeQuote(
          read(WEEK, [
            [0, 8000, 8200],
            [1, 8200, 8400],
            [4, 8400, 8800],
          ])
        )
        expect(quote).toEqual({
          day: WibDate.make("2026-11-06"),
          close: 8800,
          change: 10,
        })
      })
  )

  it.effect("falls in the Range for a lower last close", () =>
    Effect.gen(function* () {
      const quote = yield* rangeQuote(
        read(WEEK, [
          [1, 10_000, 9800],
          [2, 9800, 9500],
        ])
      )
      expect(quote).toEqual({
        day: WibDate.make("2026-11-04"),
        close: 9500,
        change: -5,
      })
    })
  )

  it.effect("takes the newest candle's day when the Range ends on a gap", () =>
    Effect.gen(function* () {
      const quote = yield* rangeQuote(read(WEEK, [[2, 9000, 9000]]))
      expect(quote).toEqual({
        day: WibDate.make("2026-11-04"),
        close: 9000,
        change: 0,
      })
    })
  )

  it.effect("has no quote for a Range without a candle", () =>
    Effect.gen(function* () {
      expect(yield* rangeQuote(read(WEEK, []))).toBeUndefined()
    })
  )

  it.effect("has a close but no change from an open of 0", () =>
    Effect.gen(function* () {
      const quote = yield* rangeQuote(read(WEEK, [[0, 0, 50]]))
      expect(quote).toEqual({
        day: WibDate.make("2026-11-02"),
        close: 50,
        change: undefined,
      })
    })
  )
})

describe("headerQuote", () => {
  it.effect("names a preset Range by itself and Custom as the range", () =>
    Effect.gen(function* () {
      const week = read(WEEK, [[0, 8000, 8800]])
      const figures = yield* rangeQuote(week)
      expect(yield* headerQuote(week, { range: "2W" })).toEqual({
        range: "2W",
        figures,
      })
      expect(
        yield* headerQuote(week, {
          from: WibDate.make("2026-11-02"),
          to: WibDate.make("2026-11-06"),
        })
      ).toEqual({ range: "the range", figures })
    })
  )
})
