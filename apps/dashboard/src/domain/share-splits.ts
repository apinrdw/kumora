// A stock split or reverse split between KSEI's lists of holders and a close,
// or between two lists (spec apinrdw/kumora#1236): a close is on the new shares
// from the ex-date, while the above-5% and above-1% lists still count the old
// ones for two trading days, and a month's list stands for weeks. Bonus shares
// and stock dividends are such a split too, whose new shares the lists count
// from the day they are paid out, some three weeks after the ex-date. Pure:
// the read is server/corporate-actions/store.ts.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { groupBy } from "../lib/group-by.ts"
import { tradingDayAfter } from "../lib/trading-days.ts"

// A stock's applied split, reverse split or bonus issue, or a held one, whose
// factor isn't known.
export const ShareSplit = Schema.Struct({
  code: StockCode,
  exDate: WibDate,
  // The day bonus shares are paid out; null for a split or reverse split.
  paidOn: Schema.NullOr(WibDate),
  // The adjustment factor (GLOSSARY.md), the shares before over those after:
  // it multiplies a price from before the ex-date and divides shares. Null
  // while held.
  factor: Schema.NullOr(Schema.Number),
  // The factor that counts shares: null while held, and when an admin applied
  // the closes' factor, whose prices are rounded to a tick. That one values a
  // stake well enough, but would show each holder trading what it is off by.
  shareFactor: Schema.NullOr(Schema.Number),
})
export type ShareSplit = typeof ShareSplit.Type

type Dates = Pick<ShareSplit, "exDate" | "paidOn">
type Terms = Dates & Pick<ShareSplit, "factor">

// The first day whose KSEI list counts a split's new shares: the second
// trading day after the ex-date, as trades settle, or the day bonus shares
// are paid out.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
export const newSharesFrom = ({ exDate, paidOn }: Dates) =>
  paidOn === null
    ? Effect.flatMap(tradingDayAfter(exDate), tradingDayAfter)
    : Effect.succeed(paidOn)

// Whether a KSEI list dated `list` counts the split's new shares.
export const holdsNewShares = (list: WibDate, split: Dates) =>
  Effect.map(newSharesFrom(split), (from) => list >= from)

// The splits whose new shares first show on each of `lists`, KSEI lists'
// dates, oldest first, by that list: those between it and the one before. One
// the first of them counts already is between none.
export const splitsByList = Effect.fnUntraced(function* <S extends ShareSplit>(
  lists: ReadonlyArray<string>,
  splits: ReadonlyArray<S>
) {
  const byList = new Map<string, Array<S>>()
  for (const split of splits) {
    const from = yield* newSharesFrom(split)
    const at = lists.findIndex((list) => list >= from)
    const list = lists[at]
    if (at < 1 || list === undefined) continue
    byList.set(list, [...(byList.get(list) ?? []), split])
  }
  return byList
})

// What the shares of the list before are divided by to count them as a list
// does, when splits are between the two; "unknown" when one's `shareFactor` is.
export const ShareFactor = Schema.Union([
  Schema.Number,
  Schema.Literal("unknown"),
])
export type ShareFactor = typeof ShareFactor.Type

// The share factor to each of `lists` that has splits between it and the one
// before, from one stock's `splits`.
export const shareFactors = Effect.fnUntraced(function* (
  lists: ReadonlyArray<string>,
  splits: ReadonlyArray<ShareSplit>
) {
  const factors = new Map<string, ShareFactor>()
  for (const [list, between] of yield* splitsByList(lists, splits))
    factors.set(
      list,
      between.reduce<ShareFactor>(
        (product, { shareFactor }) =>
          product === "unknown" || shareFactor === null
            ? "unknown"
            : product * shareFactor,
        1
      )
    )
  return factors
})

// `before` shares of the list before in the shares of the list that has `now`
// of them, undefined where the holder isn't on it. A ratio that isn't a whole
// number of new shares for an old one leaves parts of a share, which KSEI
// rounds in each of the `accounts` it sums: `now` itself when that alone can be
// the difference.
export const sharesAcross = (
  factor: number,
  before: number,
  now: number | undefined,
  accounts = 1
) =>
  Effect.sync(() => {
    const across = Math.round(before / factor)
    const each = 1 / factor
    const isWhole = Math.abs(each - Math.round(each)) < 1e-9
    return !isWhole && now !== undefined && Math.abs(now - across) <= accounts
      ? now
      : across
  })

// A holder's securities accounts, `before` as the list that has `now` counts
// their shares.
export const accountsAcross = <
  A extends { readonly custodian: string; readonly scripless: number },
>(
  factor: number,
  before: ReadonlyArray<A>,
  now: ReadonlyArray<Pick<A, "custodian" | "scripless">>
) =>
  Effect.forEach(
    before,
    Effect.fnUntraced(function* (account) {
      const across = yield* sharesAcross(factor, account.scripless, undefined)
      const same = now.find(
        ({ custodian, scripless }) =>
          custodian === account.custodian && Math.abs(scripless - across) <= 1
      )
      return {
        ...account,
        scripless: yield* sharesAcross(
          factor,
          account.scripless,
          same?.scripless
        ),
      }
    })
  )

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
  Effect.filter(splits, (split) =>
    split.exDate > on
      ? Effect.succeed(false)
      : Effect.map(holdsNewShares(list, split), (counted) => !counted)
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
