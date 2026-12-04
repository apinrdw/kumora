// Book readings (spec apinrdw/kumora#517, "Book readings"): what the order
// book radar measures from one stock code's order book. The trading-day
// Durable Object reads every changed book on each delta tick in Sessions 1
// and 2; the Market Live Waves page reads a recorded day's stored frame at the
// cursor with the same functions.
import { Effect, Schema, SchemaGetter } from "effect"

import { kindOf } from "./code-list.ts"
import { StockCode } from "./codes.ts"
import { SHARES_PER_LOT, type BookLevel, type OrderBook } from "./order-book.ts"
import { wibDateAt, type MarketPhase } from "./schedule.ts"
import { priceLimitsOf, ticksBetween } from "./ticks.ts"

// Every reading covers the best 5 levels a side, fixed: the user
// can't change it. See spec apinrdw/kumora#517, "Book readings".
const NEAR_LEVELS = 5

// The market phases book readings are read and book events found in: Sessions
// 1 and 2. In any other, readings keep their last values, marked as paused.
export const READING_PHASES: ReadonlySet<MarketPhase> = new Set([
  "session-1",
  "session-2",
])

// One side's readings over its best five levels: its lots, and its lots per
// order (none without an order).
// Decision: readings drop near depth, empty ticks and spread; lots stay
// (packages/relay/docs/adr/0013-book-readings-drop-near-depth-empty-ticks-and-spread.md)
const SideReadings = Schema.Struct({
  lots: Schema.Finite,
  lotsPerOrder: Schema.UndefinedOr(Schema.Finite),
})
type SideReadings = typeof SideReadings.Type

// The auto-reject limit a code sits at.
export type Limit = "upper" | "lower"

// One code's readings. Imbalance runs from -1 (offers only) to 1 (bids only),
// none when both sides are empty. `at` is the book's as-of.
const BookReadingsFields = Schema.Struct({
  code: StockCode,
  at: Schema.DateTimeUtc,
  imbalance: Schema.UndefinedOr(Schema.Finite),
  bid: SideReadings,
  offer: SideReadings,
})

// A reading's tuple: [code, as-of, imbalance, bid lots, bid lots per order,
// offer lots, offer lots per order], none as null. Encoding rounds imbalance
// to 4 places and lots per order to 2: finer digits are noise on the page.
// Decision: book readings travel as a tuple, not a keyed object
// (packages/relay/docs/adr/0014-book-readings-travel-as-a-tuple.md)
const WireSide = [Schema.Finite, Schema.NullOr(Schema.Finite)] as const

export const BookReadings = Schema.Tuple([
  StockCode,
  Schema.DateTimeUtcFromMillis,
  Schema.NullOr(Schema.Finite),
  ...WireSide,
  ...WireSide,
]).pipe(
  Schema.decodeTo(Schema.toType(BookReadingsFields), {
    decode: SchemaGetter.transform(
      ([code, at, imbalance, bidLots, bidPerOrder, offerLots, offerPerOrder]) =>
        ({
          code,
          at,
          imbalance: imbalance ?? undefined,
          bid: { lots: bidLots, lotsPerOrder: bidPerOrder ?? undefined },
          offer: { lots: offerLots, lotsPerOrder: offerPerOrder ?? undefined },
        }) as const
    ),
    encode: SchemaGetter.transform((readings) => {
      const rounded = (value: number | undefined, places: number) => {
        if (value === undefined) return null
        const scale = 10 ** places
        return Math.round(value * scale) / scale
      }
      const side = (each: SideReadings) =>
        [each.lots, rounded(each.lotsPerOrder, 2)] as const
      return [
        readings.code,
        readings.at,
        rounded(readings.imbalance, 4),
        ...side(readings.bid),
        ...side(readings.offer),
      ] as const
    }),
  })
)
export type BookReadings = typeof BookReadings.Type

// One side's best five levels, best first.
const readSide = (levels: ReadonlyArray<BookLevel>) =>
  Effect.sync((): SideReadings => {
    let lots = 0
    let orders = 0
    for (const level of levels.slice(0, NEAR_LEVELS)) {
      lots += level.lots
      orders += level.orders
    }
    return { lots, lotsPerOrder: orders > 0 ? lots / orders : undefined }
  })

// Whether a code sits at an auto-reject limit: one side of its readings
// empty and its last price at the limit its previous close sets, under its
// instrument's rule on the readings' day. Special Monitoring Board codes show
// no readings, so a share takes the regular boards' rule.
// Decision: readings read their book alone; marks mixing inputs derive on the page
// (packages/relay/docs/adr/0015-book-readings-read-their-book-alone.md)
export const limitOf = Effect.fnUntraced(function* (
  readings: BookReadings,
  prices: {
    readonly last: number | undefined
    readonly previousClose: number | undefined
  }
) {
  const { last, previousClose } = prices
  if (previousClose === undefined || last === undefined) return undefined
  const kind = yield* kindOf(readings.code)
  const limits = yield* priceLimitsOf(
    previousClose,
    yield* wibDateAt(readings.at),
    kind === "share" ? "regular" : kind
  )
  if (readings.offer.lots === 0 && last >= limits.upper) return "upper" as const
  if (readings.bid.lots === 0 && last <= limits.lower) return "lower" as const
  return undefined
})

// A book is read for a heavy side when its imbalance is at least
// 50% either way: one side holds 3× the other's lots over the best five
// levels. See apinrdw/kumora#601.
const HEAVY_IMBALANCE = 0.5
// Big orders when the heavy side's lots per order is at least 1.5×
// the other side's, small orders at 1× or less, and none between, so a
// near-tie doesn't flip the tag and fire alerts. See apinrdw/kumora#601.
const BIG_ORDERS_RATIO = 1.5
const SMALL_ORDERS_RATIO = 1

// A lopsided book's heavy side, and whether it holds big or small orders
// against the other: `ratio` is its lots per order over the other's.
export interface HeavySide {
  readonly side: "bid" | "offer"
  readonly orders: "big" | "small"
  readonly ratio: number
}

// The heavy side of `readings` at `limit`, the code's limit mark: none for a
// book under 50% lopsided, with an empty side, at a limit, or with a ratio
// between small and big orders. Like the limit, it is derived on the page
// (the Decision at `limitOf`), so the wire carries nothing new.
export const heavySideOf = (readings: BookReadings, limit: Limit | undefined) =>
  Effect.sync((): HeavySide | undefined => {
    const { imbalance } = readings
    if (limit !== undefined || imbalance === undefined) return undefined
    if (Math.abs(imbalance) < HEAVY_IMBALANCE) return undefined
    const side = imbalance > 0 ? "bid" : "offer"
    const [heavy, other] =
      side === "bid"
        ? [readings.bid, readings.offer]
        : [readings.offer, readings.bid]
    if (heavy.lotsPerOrder === undefined || other.lotsPerOrder === undefined)
      return undefined
    const ratio = heavy.lotsPerOrder / other.lotsPerOrder
    if (ratio >= BIG_ORDERS_RATIO) return { side, orders: "big", ratio }
    if (ratio <= SMALL_ORDERS_RATIO) return { side, orders: "small", ratio }
    return undefined
  })

// `book`'s readings.
export const bookReadingsOf = Effect.fnUntraced(function* (book: OrderBook) {
  const bid = yield* readSide(book.bids)
  const offer = yield* readSide(book.offers)
  const total = bid.lots + offer.lots
  const readings: BookReadings = {
    code: book.code,
    at: book.at,
    imbalance: total > 0 ? (bid.lots - offer.lots) / total : undefined,
    bid,
    offer,
  }
  return readings
})

// An order size for the fill estimate: a rupiah amount or a count of lots.
export interface OrderSize {
  readonly unit: "rupiah" | "lots"
  readonly amount: number
}

// What filling an order against one side would take: the levels used, the
// last price reached, the average fill price and its slippage from the best
// price, and the lots and rupiah filled. `short` marks a size the levels the
// book carries can't fill; the lots and rupiah are then what they cover.
export interface FillEstimate {
  readonly levels: number
  readonly last: number
  readonly average: number
  readonly slippage: { readonly ticks: number; readonly percent: number }
  readonly lots: number
  readonly rupiah: number
  readonly short: boolean
}

// Filling `size` at market against `book`: a buy walks the offers and a sell
// the bids, best first, in whole lots. None when nothing fills: the side is
// empty, or the size is short of one lot at the best price.
export const fillEstimateOf = Effect.fnUntraced(function* (
  book: OrderBook,
  side: "buy" | "sell",
  size: OrderSize
) {
  const levels = side === "buy" ? book.offers : book.bids
  let left = size.amount
  let lots = 0
  let rupiah = 0
  let used = 0
  for (const level of levels) {
    const lot = level.price * SHARES_PER_LOT
    const take = Math.min(
      level.lots,
      size.unit === "lots" ? left : Math.floor(left / lot)
    )
    if (take <= 0) break
    lots += take
    rupiah += take * lot
    used += 1
    left -= size.unit === "lots" ? take : take * lot
  }
  const best = levels[0]
  const last = levels[used - 1]
  if (best === undefined || last === undefined) return undefined
  const average = rupiah / lots / SHARES_PER_LOT
  const fill: FillEstimate = {
    levels: used,
    last: last.price,
    average,
    slippage: {
      ticks: yield* ticksBetween(
        Math.min(best.price, last.price),
        Math.max(best.price, last.price)
      ),
      percent: (Math.abs(average - best.price) / best.price) * 100,
    },
    lots,
    rupiah,
    // Every level used and still a lot or more to fill.
    short:
      used === levels.length &&
      left >= (size.unit === "lots" ? 1 : last.price * SHARES_PER_LOT),
  }
  return fill
})
