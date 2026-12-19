// The Holdings tab's Holdings month (GLOSSARY.md "Holdings month"): the one
// month its monthly panels show, each its own report's month at or before it.
//
// Decision: the Holdings tab's monthly panels share one month and one origin
// (apps/dashboard/docs/adr/0184-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
import { Effect } from "effect"

import type { StockPage } from "@/server/holdings/stock-page"

// Every month, `YYYY-MM`, that Shareholders composition's, Holder size's,
// Holding composition's or Major holders' report has the stock in, oldest
// first.
export const holdingsMonths = (page: StockPage) =>
  Effect.sync((): ReadonlyArray<string> => {
    const months = new Set<string>()
    for (const { dataDate, held } of page.months)
      if (held) months.add(dataDate.slice(0, 7))
    for (const { dataDate, holding } of page.holderSize)
      if (holding !== undefined) months.add(dataDate.slice(0, 7))
    for (const { month, holdings } of page.series)
      if (holdings !== undefined) months.add(month)
    for (const { dataDate, holders } of page.majorHolders)
      if (holders.length > 0) months.add(dataDate.slice(0, 7))
    return [...months].sort()
  })

// The Holdings month a URL's `month` names among `months`: the newest at or
// before it, the first for one before them all, and the newest without one.
export const holdingsMonth = (
  months: ReadonlyArray<string>,
  requested: string | undefined
) =>
  Effect.sync(() =>
    requested === undefined
      ? months.at(-1)
      : (months.filter((month) => month <= requested).at(-1) ?? months[0])
  )

// The newest of `items`, oldest first, whose month is at or before `month`.
export const atOrBefore = <A>(
  items: ReadonlyArray<A>,
  monthOfItem: (item: A) => string,
  month: string | undefined
) =>
  Effect.sync(() =>
    month === undefined
      ? items.at(-1)
      : items.filter((item) => monthOfItem(item).slice(0, 7) <= month).at(-1)
  )
