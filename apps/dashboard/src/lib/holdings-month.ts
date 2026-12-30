// The Holdings tab's Holdings month (GLOSSARY.md "Holdings month"): the one
// month its monthly panels show, each its own report's month at or before it.
//
// Decision: the Holdings tab's monthly panels share one month and one origin
// (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
import { Effect } from "effect"

import { type Month, monthOf } from "@/domain/holdings"
import type { StockPage } from "@/server/holdings/stock-page"

// The four monthly reports of a stock page.
type MonthlyReports = Pick<
  StockPage,
  "months" | "holderSize" | "series" | "majorHolders"
>

// Every month that Shareholders composition's, Holder size's, Holding
// composition's or Major holders' report has the stock in, oldest first.
export const holdingsMonths = Effect.fnUntraced(function* (
  page: MonthlyReports
) {
  const months = new Set<Month>()
  for (const { dataDate, held } of page.months)
    if (held) months.add(yield* monthOf(dataDate))
  for (const { dataDate, holding } of page.holderSize)
    if (holding !== undefined) months.add(yield* monthOf(dataDate))
  for (const { month, holdings } of page.series)
    if (holdings !== undefined) months.add(month)
  for (const { dataDate, holders } of page.majorHolders)
    if (holders.length > 0) months.add(yield* monthOf(dataDate))
  return [...months].sort()
})

// What every control that sets the Holdings month is handed: the Holdings
// months, the only ones it offers, and the setter.
export type MonthPick = {
  readonly months: ReadonlyArray<Month>
  readonly onMonth: (month: Month) => void
}

// The Holdings month a URL's `month` names among `months`: the newest at or
// before it, the first for one before them all, and the newest without one.
export const holdingsMonth = (
  months: ReadonlyArray<Month>,
  requested: Month | undefined
) =>
  Effect.sync(() =>
    requested === undefined
      ? months.at(-1)
      : (months.filter((month) => month <= requested).at(-1) ?? months[0])
  )

// The newest of `items`, oldest first, whose month is at or before `month`;
// the newest of them all without one. `dateOf` is an item's data date or
// month.
export const atOrBefore = <A>(
  items: ReadonlyArray<A>,
  dateOf: (item: A) => string,
  month: Month | undefined
) =>
  Effect.gen(function* () {
    if (month === undefined) return items.at(-1)
    let newest: A | undefined
    for (const item of items)
      if ((yield* monthOf(dateOf(item))) <= month) newest = item
    return newest
  })

// Shareholders composition's month at or before the Holdings month `shown`, and
// the report's month before it, undefined when that report doesn't have the
// stock; undefined when no month at or before it does.
export const compositionOn = Effect.fnUntraced(function* (
  page: Pick<StockPage, "months" | "compositions">,
  shown: Month | undefined
) {
  const month = yield* atOrBefore(
    page.compositions,
    ({ dataDate }) => dataDate,
    shown
  )
  if (month === undefined) return undefined
  const before = page.months
    .filter(({ dataDate }) => dataDate < month.dataDate)
    .at(-1)
  return {
    month,
    previous: page.compositions.find(
      ({ dataDate }) => dataDate === before?.dataDate
    ),
  }
})
