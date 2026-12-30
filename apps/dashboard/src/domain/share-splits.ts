// A stock split or reverse split between KSEI's lists of holders and a close
// (spec apinrdw/kumora#1236): a close is on the new shares from the ex-date,
// while the above-5% and above-1% lists still count the old ones for two
// trading days, and a month's list stands for weeks. Pure: the read is
// server/corporate-actions/store.ts.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { groupBy } from "../lib/group-by.ts"
import { tradingDayAfter } from "../lib/trading-days.ts"

// A stock's applied split or reverse split, or a held one, whose factor
// isn't known.
export const ShareSplit = Schema.Struct({
  code: StockCode,
  exDate: WibDate,
  // The adjustment factor (GLOSSARY.md), old shares over new: it multiplies
  // a price from before the ex-date and divides shares. Null while held.
  factor: Schema.NullOr(Schema.Number),
})
export type ShareSplit = typeof ShareSplit.Type

type Terms = Pick<ShareSplit, "exDate" | "factor">

// Whether a KSEI list dated `list` counts the new shares of a split of
// `exDate`: from the second trading day after it, as trades settle.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
export const holdsNewShares = Effect.fnUntraced(function* (
  list: WibDate,
  exDate: WibDate
) {
  return list >= (yield* tradingDayAfter(yield* tradingDayAfter(exDate)))
})

// What a share is worth as a list counts it, in rupiah; "split held" when a
// held split stands between the list and the close.
export const ListedPrice = Schema.Union([
  Schema.Number,
  Schema.Literal("split held"),
])
export type ListedPrice = typeof ListedPrice.Type

// Those of `splits` between the list dated `list` and a close of `on`, no
// earlier than the list: the close is after them and the list isn't, so it
// still counts their old shares.
const splitsBetween = <S extends Terms>(
  on: WibDate,
  list: WibDate,
  splits: ReadonlyArray<S>
) =>
  Effect.filter(splits, ({ exDate }) =>
    exDate > on
      ? Effect.succeed(false)
      : Effect.map(holdsNewShares(list, exDate), (counted) => !counted)
  )

// A share as the list dated `list` counts it, at `close`, the stock's close
// of `on`, no earlier than the list. `splits` are the stock's, any number and
// in any order. One matters only between the two: an old share is then worth
// its new ones.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const listedPrice = Effect.fnUntraced(function* (
  { close, on }: { readonly close: number; readonly on: WibDate },
  list: WibDate,
  splits: ReadonlyArray<Terms>
): Effect.fn.Return<ListedPrice> {
  let price = close
  for (const { factor } of yield* splitsBetween(on, list, splits)) {
    if (factor === null) return "split held"
    price /= factor
  }
  return price
})

// The price of each stock of `closes`, all of the day `on`, as the list
// dated `list` counts its shares.
export const listedPrices = Effect.fnUntraced(function* (
  closes: ReadonlyMap<StockCode, number>,
  on: WibDate,
  list: WibDate,
  splits: ReadonlyArray<ShareSplit>
) {
  const prices = new Map<StockCode, ListedPrice>(closes)
  for (const [code, of] of yield* groupBy(splits, (split) => split.code)) {
    const close = closes.get(code)
    if (close !== undefined)
      prices.set(code, yield* listedPrice({ close, on }, list, of))
  }
  return prices
})

// For each of `prices` that a split sets apart from the close of `on`, that
// split's ex-date, the earliest of several: the list dated `list` still counts
// the shares from before it, so a stake's shares times the close isn't its
// value.
export const uncountedSplits = Effect.fnUntraced(function* (
  prices: ReadonlyMap<StockCode, ListedPrice>,
  on: WibDate,
  list: WibDate,
  splits: ReadonlyArray<ShareSplit>
) {
  const dates = new Map<StockCode, WibDate>()
  for (const { code, exDate } of yield* splitsBetween(on, list, splits)) {
    if (typeof prices.get(code) !== "number") continue
    const earliest = dates.get(code)
    if (earliest === undefined || exDate < earliest) dates.set(code, exDate)
  }
  return dates
})
