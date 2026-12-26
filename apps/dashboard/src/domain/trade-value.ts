// What an insider trade (GLOSSARY.md) is worth: its price as filed, checked
// against the stock's close of a day near it.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { shiftDay } from "../lib/broker-inventory.ts"

// The most times a price a share is over or under the close.
export const PRICE_RANGE = 10

// The days either side of a trade's own its close may come from.
export const PRICE_DAYS = 30

// The close each trade day's prices are checked against, read by its price
// window; no entry where there is none.
export type Closes = ReadonlyMap<WibDate, number>

// The days a trade day's close may come from: `since` up to the day before
// `until`.
export interface PriceWindow {
  readonly day: WibDate
  readonly since: WibDate
  readonly until: WibDate
}

// PRICE_DAYS either side of `day`, cut at the splits around it: a close
// across one is on another basis.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
export const windowOf = Effect.fnUntraced(function* (
  day: WibDate,
  splits: ReadonlyArray<{ readonly exDate: WibDate }>
) {
  let since = yield* shiftDay(day, { days: -PRICE_DAYS })
  let until = yield* shiftDay(day, { days: PRICE_DAYS + 1 })
  for (const { exDate } of splits)
    if (exDate <= day) since = exDate > since ? exDate : since
    else until = exDate < until ? exDate : until
  return { day, since, until } satisfies PriceWindow
})

// The rupiah value of a trade of `shares` at `price` as filed. A price out of
// the close's range is the trade's total when a share of it is in range. A
// close never stands in for the price filed.
export const valueOf = (
  shares: number,
  price: number | null,
  close: number | undefined
) =>
  Effect.sync(() => {
    if (price === null || close === undefined) return undefined
    const inRange = (each: number) =>
      each > 0 && each * PRICE_RANGE >= close && each <= close * PRICE_RANGE
    if (inRange(price)) return shares * price
    return inRange(price / shares) ? price : undefined
  })
