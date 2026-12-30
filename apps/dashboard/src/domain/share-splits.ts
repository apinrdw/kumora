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

// A share as the list dated `list` counts it, at `close`, the stock's close
// of `on`, no earlier than the list. `splits` are the stock's, any number and
// in any order. One matters only when the close is after it and the list
// isn't: an old share is then worth its new ones.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const listedPrice = Effect.fnUntraced(function* (
  { close, on }: { readonly close: number; readonly on: WibDate },
  list: WibDate,
  splits: ReadonlyArray<Terms>
): Effect.fn.Return<ListedPrice> {
  let price = close
  for (const { exDate, factor } of splits) {
    if (exDate > on || (yield* holdsNewShares(list, exDate))) continue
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
