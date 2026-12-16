// A seeded day of one code's regular-board trades, as the trading-day object
// sends them: a candle and a footprint each minute, value in rupiah, lots by
// price and side. A failure replays from its seed.
import type { Candle, Footprint, StockCode } from "@workspace/relay"
import { DateTime } from "effect"

const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
  return seed / 2 ** 31
}

interface Trade {
  readonly price: number
  readonly lots: number
  readonly side: "buy" | "sell" | "none"
}

const minuteOf = (
  code: StockCode,
  minute: number,
  trades: ReadonlyArray<Trade>
) => {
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
    code,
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
    code,
    minute: DateTime.makeUnsafe(minute),
    cells: [...cells]
      .sort(([a], [b]) => a - b)
      .map(([price, lots]) => ({ price, ...lots })),
  }
  return { candle, footprint }
}

// `minutes` minutes from `start` (epoch ms), the first the opening auction's
// match with no side.
export const seededDay = (
  seed: number,
  code: StockCode,
  start: number,
  minutes: number
) => {
  const next = random(seed)
  const candles: Array<Candle> = []
  const footprints: Array<Footprint> = []
  let price = 4_500
  for (let index = 0; index < minutes; index += 1) {
    const trades: Array<Trade> = []
    const count = 1 + Math.floor(next() * 40)
    for (let each = 0; each < count; each += 1) {
      price = Math.max(2_000, price + 25 * Math.round(next() * 4 - 2))
      const roll = next()
      trades.push({
        price,
        lots: 1 + Math.floor(next() ** 3 * 50_000),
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
    const { candle, footprint } = minuteOf(code, start + index * 60_000, trades)
    candles.push(candle)
    footprints.push(footprint)
  }
  return { candles, footprints }
}
