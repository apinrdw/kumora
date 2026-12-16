import {
  StockCode,
  type BookFigures,
  type Candle,
  type Footprint,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { bookReading } from "@/lib/book-figures"
import { footprintColumns } from "@/lib/footprint"

const UNTR = StockCode.make("UNTR")

// A seeded generator, so a failure replays.
const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
  return seed / 2 ** 31
}

interface Trade {
  readonly price: number
  readonly lots: number
  readonly side: "buy" | "sell" | "none"
}

// One minute's candle and footprint from its regular-board trades, as the
// trading-day object sends them: value in rupiah, lots by price and side.
const minuteOf = (minute: number, trades: ReadonlyArray<Trade>) => {
  const cells = new Map<number, { sell: number; buy: number; none: number }>()
  let value = 0
  let buyValue = 0
  let sellValue = 0
  let volume = 0
  for (const trade of trades) {
    const tradeValue = trade.price * trade.lots * 100
    value += tradeValue
    volume += trade.lots
    if (trade.side === "buy") buyValue += tradeValue
    if (trade.side === "sell") sellValue += tradeValue
    const cell = cells.get(trade.price) ?? { sell: 0, buy: 0, none: 0 }
    cell[trade.side] += trade.lots
    cells.set(trade.price, cell)
  }
  const prices = trades.map((trade) => trade.price)
  const candle: Candle = {
    code: UNTR,
    minute: DateTime.makeUnsafe(minute),
    open: prices[0]!,
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices.at(-1)!,
    volume,
    value,
    buyValue,
    sellValue,
    frequency: trades.length,
  }
  const footprint: Footprint = {
    code: UNTR,
    minute: DateTime.makeUnsafe(minute),
    cells: [...cells]
      .sort(([a], [b]) => a - b)
      .map(([price, lots]) => ({ price, ...lots })),
  }
  return { candle, footprint }
}

describe("a book's reading of its figures", () => {
  it.effect(
    "has the footprint chart's VWAP, to the rupiah, at every minute of a day",
    () =>
      Effect.gen(function* () {
        const next = random(974)
        const start = Date.parse("2026-11-09T08:58:00+07:00")
        const candles: Array<Candle> = []
        const footprints: Array<Footprint> = []
        const figures = {
          code: UNTR,
          value: 0,
          volume: 0,
          buyValue: 0,
          sellValue: 0,
        }
        const wrong: Array<string> = []
        let price = 4_500
        for (let index = 0; index < 330; index += 1) {
          const trades: Array<Trade> = []
          const count = 1 + Math.floor(next() * 40)
          for (let each = 0; each < count; each += 1) {
            price = Math.max(2_000, price + 25 * Math.round(next() * 4 - 2))
            const roll = next()
            trades.push({
              price,
              lots: 1 + Math.floor(next() ** 3 * 50_000),
              // The first minute is the opening auction's match.
              side:
                index === 0
                  ? "none"
                  : roll < 0.45
                    ? "buy"
                    : roll < 0.9
                      ? "sell"
                      : "none",
            })
          }
          const { candle, footprint } = minuteOf(start + index * 60_000, trades)
          candles.push(candle)
          footprints.push(footprint)
          figures.value += candle.value
          figures.volume += candle.volume
          figures.buyValue += candle.buyValue
          figures.sellValue += candle.sellValue
          const line = (yield* footprintColumns(
            candles,
            footprints,
            Infinity
          )).at(-1)!.vwap!.mean
          const book = (yield* bookReading(figures)).vwap!
          if (Math.round(book) !== Math.round(line))
            wrong.push(`minute ${index}: book ${book}, line ${line}`)
        }
        expect(wrong).toEqual([])
      })
  )

  it.effect(
    "has a net flow of buy value less sell value, and the buy share of both",
    () =>
      Effect.gen(function* () {
        const figures: BookFigures = {
          code: UNTR,
          value: 2_004_500,
          volume: 20,
          buyValue: 705_500,
          sellValue: 299_000,
        }
        const reading = yield* bookReading(figures)
        expect(reading.vwap).toBe(1_002.25)
        expect(reading.netFlow).toBe(406_500)
        expect(reading.buyShare).toBeCloseTo(70.2339, 4)
      })
  )

  it.effect(
    "has no buy share before an aggressor trade, and nothing without figures",
    () =>
      Effect.gen(function* () {
        expect(
          yield* bookReading({
            code: UNTR,
            value: 1_000_000,
            volume: 10,
            buyValue: 0,
            sellValue: 0,
          })
        ).toEqual({
          vwap: 1_000,
          netFlow: 0,
          buyShare: undefined,
          rvol: undefined,
        })
        expect(yield* bookReading(undefined)).toEqual({
          vwap: undefined,
          netFlow: undefined,
          buyShare: undefined,
          rvol: undefined,
        })
      })
  )

  it.effect(
    "has a relative volume of today's volume over the baseline's, none without one",
    () =>
      Effect.gen(function* () {
        const figures: BookFigures = {
          code: UNTR,
          value: 3_000_000,
          volume: 30,
          buyValue: 0,
          sellValue: 0,
        }
        expect((yield* bookReading(figures)).rvol).toBeUndefined()
        expect(
          (yield* bookReading({ ...figures, baselineVolume: 8 })).rvol
        ).toBe(3.75)
        expect(
          (yield* bookReading({ ...figures, baselineVolume: 0 })).rvol
        ).toBeUndefined()
      })
  )
})
