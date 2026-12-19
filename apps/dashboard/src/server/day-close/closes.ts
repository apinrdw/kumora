// A sealed day's Day close rows (spec apinrdw/kumora#1045, "Day close"), from
// what its trading-day object stored: each code's last regular-board
// `liveprice` frame, whose totals count every board and whose previous close
// is the exchange's, and its candles, which hold its regular-board trades.
import { INDEX_CODES, SHARES_PER_LOT, type StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { DayClose } from "@/lib/market-summary"

import type { LivePrice } from "../market-live/stockbit-liveprice.ts"

// One code's candles folded into its day.
export interface CandleDay {
  readonly code: StockCode
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
  readonly value: number
  readonly frequency: number
}

const isIndex = (code: StockCode) => INDEX_CODES.includes(code)

// The frame's figure, else the candles', else the last price.
const filled = (
  frame: number | undefined,
  candles: number | undefined,
  last: number
) => frame ?? candles ?? last

// A code with a frame: the frame's figures, its range filled from its
// candles when the frame carried none.
const fromFrame = (
  price: LivePrice,
  day: CandleDay | undefined
): DayClose | undefined => {
  const last = price.last ?? day?.close
  if (last === undefined || price.frequency === 0) return undefined
  return {
    code: price.code,
    last,
    ...(price.previous === undefined ? {} : { previousClose: price.previous }),
    open: filled(price.open, day?.open, last),
    high: filled(price.high, day?.high, last),
    low: filled(price.low, day?.low, last),
    value: price.value,
    volume: price.volume / SHARES_PER_LOT,
    frequency: price.frequency,
    regularValue: day?.value ?? 0,
  }
}

// A code no frame named: its candles' figures, with no previous close.
const fromCandles = (day: CandleDay): DayClose => ({
  code: day.code,
  last: day.close,
  open: day.open,
  high: day.high,
  low: day.low,
  value: day.value,
  volume: day.volume,
  frequency: day.frequency,
  regularValue: day.value,
})

// One row a stock code that traded: its frame's figures, or, for a code no
// frame named, its candles'. A code with a frame but no trade has none.
export const dayClosesOf = (
  prices: ReadonlyArray<LivePrice>,
  candles: ReadonlyArray<CandleDay>
) =>
  Effect.sync(() => {
    const candled = new Map<StockCode, CandleDay>()
    for (const day of candles)
      if (!isIndex(day.code)) candled.set(day.code, day)
    const closes: Array<DayClose> = []
    for (const price of prices) {
      if (price.isIndex || isIndex(price.code)) continue
      const close = fromFrame(price, candled.get(price.code))
      if (close !== undefined) closes.push(close)
      candled.delete(price.code)
    }
    for (const day of candled.values()) closes.push(fromCandles(day))
    return closes
  })
