// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// summed up part by part. Each part is one pure function of the day's Day
// close (and, for the parts that read them, its broker totals).
import {
  WibDate,
  isTradingDay,
  type InvestorType,
  type StockCode,
} from "@workspace/relay"
import { Effect } from "effect"

/**
 * One traded stock code's Day close. Value is in rupiah and volume in lots,
 * over every board; `regularValue` is the regular board's value alone. The
 * previous close is the exchange's, absent when no frame carried it.
 */
export interface DayClose {
  readonly code: StockCode
  readonly last: number
  readonly previousClose?: number
  readonly open: number
  readonly high: number
  readonly low: number
  readonly value: number
  readonly volume: number
  readonly frequency: number
  readonly regularValue: number
}

/** Breadth's counts: codes Up, Down and Unchanged. */
export interface BreadthCounts {
  readonly up: number
  readonly down: number
  readonly unchanged: number
}

/**
 * Breadth over `closes`, under Market Ocean's rule: the last price against
 * the previous close; a code with no trade or no previous close is in no
 * group. Any set of codes: the whole market, or one sector's.
 */
export const breadthOf = (closes: ReadonlyArray<DayClose>) =>
  Effect.sync(() => {
    let up = 0
    let down = 0
    let unchanged = 0
    for (const { last, previousClose, frequency } of closes) {
      if (frequency === 0 || previousClose === undefined) continue
      if (last > previousClose) up += 1
      else if (last < previousClose) down += 1
      else unchanged += 1
    }
    return { up, down, unchanged } satisfies BreadthCounts
  })

/** IHSG's close, and its change from the trading day before when known. */
export interface IhsgClose {
  readonly close: number
  readonly change?: number
  readonly changePercent?: number
}

const DAY_MS = 86_400_000

// The trading day before `day`, none when the schedule doesn't bake its
// year.
const tradingDayBefore = Effect.fnUntraced(function* (day: WibDate) {
  let at = Date.parse(day)
  for (;;) {
    at -= DAY_MS
    const earlier = WibDate.make(new Date(at).toISOString().slice(0, 10))
    const trading = yield* isTradingDay(earlier).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
    )
    if (trading === undefined) return undefined
    if (trading) return earlier
  }
})

/**
 * IHSG on `day`, at the close its Day close kept; its change is from the
 * close the trading day before kept, and none when that day kept none.
 * IHSG's frames carry no previous close, so nothing else gives it.
 */
export const ihsgOf = Effect.fnUntraced(function* (
  day: WibDate,
  close: number | undefined,
  before:
    | { readonly day: WibDate; readonly ihsgClose: number | undefined }
    | undefined
) {
  if (close === undefined) return undefined
  const previous = before?.ihsgClose
  if (
    previous === undefined ||
    previous === 0 ||
    before?.day !== (yield* tradingDayBefore(day))
  )
    return { close } satisfies IhsgClose
  const change = close - previous
  return {
    close,
    change,
    changePercent: (change / previous) * 100,
  } satisfies IhsgClose
})

/**
 * One stock code's day by one investor type, summed over its brokers from
 * the day's broker totals: regular-board trades and auction matches, never
 * negotiated crossings. Values are in rupiah.
 */
export interface CodeTotal {
  readonly code: StockCode
  readonly investorType: InvestorType
  readonly buyValue: number
  readonly sellValue: number
}

/** Foreign buy, sell and net value in rupiah: one code's, or the market's. */
export interface ForeignValues {
  readonly buy: number
  readonly sell: number
  readonly net: number
}

/** One code's foreign values, for Foreign flow's lists. */
export interface CodeForeignFlow extends ForeignValues {
  readonly code: StockCode
}

/**
 * Foreign flow: the whole market's foreign values, and the codes with the
 * ten largest net buys and the ten largest net sells.
 */
export interface ForeignFlow extends ForeignValues {
  readonly netBuys: ReadonlyArray<CodeForeignFlow>
  readonly netSells: ReadonlyArray<CodeForeignFlow>
}

const LISTED = 10

// Larger `by` first, ties by code A–Z.
const largest = (
  flows: ReadonlyArray<CodeForeignFlow>,
  by: (flow: CodeForeignFlow) => number
) =>
  flows
    .filter((flow) => by(flow) > 0)
    .sort(
      (a, b) =>
        by(b) - by(a) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
    )
    .slice(0, LISTED)

/** Foreign flow over one day's code totals; only the foreign rows count. */
export const foreignFlowOf = (totals: ReadonlyArray<CodeTotal>) =>
  Effect.sync(() => {
    const flows: Array<CodeForeignFlow> = []
    let buy = 0
    let sell = 0
    for (const { code, investorType, buyValue, sellValue } of totals) {
      if (investorType !== "F") continue
      buy += buyValue
      sell += sellValue
      flows.push({
        code,
        buy: buyValue,
        sell: sellValue,
        net: buyValue - sellValue,
      })
    }
    return {
      buy,
      sell,
      net: buy - sell,
      netBuys: largest(flows, ({ net }) => net),
      netSells: largest(flows, ({ net }) => -net),
    } satisfies ForeignFlow
  })

/**
 * One part's state, on its own: ready with its figures, building (the
 * figures come later, as broker totals do after the close), or unavailable
 * for this day.
 */
export type Part<A> =
  | { readonly state: "ready"; readonly value: A }
  | { readonly state: "building" }
  | { readonly state: "unavailable" }

/** Every part of the page, each in its own state. */
export interface SummaryParts {
  readonly ihsg: Part<IhsgClose>
  readonly breadth: Part<BreadthCounts>
  readonly foreignFlow: Part<ForeignFlow>
}

/**
 * The page's read: the latest day with a Day close and its parts, or none
 * before the first seal that wrote one. `todayPending` marks a day shown
 * while today's summary is still to come after its close. `refreshIn` is
 * the ms until 17:01 WIB, when the page reads again.
 */
export type MarketSummary =
  | { readonly _tag: "NoDayClose"; readonly refreshIn: number }
  | {
      readonly _tag: "Day"
      readonly day: WibDate
      readonly todayPending: boolean
      readonly refreshIn: number
      readonly parts: SummaryParts
    }
