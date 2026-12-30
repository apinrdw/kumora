// The Broker inventory tab's one read (spec apinrdw/kumora#437, "Dashboard:
// broker inventory read and math"): a stock code's built days, candles and
// broker totals over a range of days, in columns, for the browser's math
// (src/lib/broker-inventory.ts) to sum.
import {
  BrokerCode,
  InvestorType,
  isTradingDay,
  type StockCode,
  WibDate,
} from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import {
  customWindow,
  type InventoryWindow,
  rangeStart,
  shiftDay,
} from "@/lib/inventory-view"

import { CorporateActionKind } from "../corporate-actions/action.ts"
import { readMarkedActions } from "../corporate-actions/store.ts"
import { readBuiltRange } from "./db.ts"

const Column = Schema.Array(Schema.Number)

// Each column is indexed alike: entry k of every array is one row. Prices
// and volume are adjusted; value and trades are what the exchange recorded.
const CandleColumns = Schema.Struct({
  // Index into `days`.
  day: Column,
  open: Column,
  high: Column,
  low: Column,
  close: Column,
  // Lots.
  volume: Column,
  value: Column,
  // Regular-board trades counted.
  trades: Column,
})
export type CandleColumns = typeof CandleColumns.Type

// One row per (day, broker, investor type) the code traded through. Lots
// are adjusted; value and Freq are what the exchange recorded.
const TotalColumns = Schema.Struct({
  // Index into `days`.
  day: Column,
  // Index into `brokers`.
  broker: Column,
  investorType: Schema.Array(InvestorType),
  buyLots: Column,
  buyValue: Column,
  sellLots: Column,
  sellValue: Column,
  // The trades bought and sold in.
  buyFreq: Column,
  sellFreq: Column,
})

// An ex-date of the range, for the chart's marker: its corporate action's
// kind and ratio, and whether it adjusted the days before it, applied with
// a factor of 1 (`unadjusted`), or is held.
const ExDate = Schema.Struct({
  day: WibDate,
  kind: CorporateActionKind,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  state: Schema.Literals(["adjusted", "unadjusted", "held"]),
})

export const BrokerInventoryRead = Schema.Struct({
  // The range asked for, clamped: `to` is the newest built day at or before
  // the asked end. With no built day yet, both are the asked ones.
  from: WibDate,
  to: WibDate,
  // The first built day there is, for the picker; none before any build.
  earliest: Schema.UndefinedOr(WibDate),
  // Today, when it is a trading day not built yet.
  pending: Schema.UndefinedOr(WibDate),
  // The chart's day axis: every trading day and built day from `from` (or
  // `earliest`, if later) to `to`, in order.
  days: Schema.Array(WibDate),
  // Per day: built, or a gap the sums carry across.
  built: Schema.Array(Schema.Boolean),
  // Per day: the trades of 1..N its build missed, 0 for a gap.
  missingTrades: Column,
  candles: CandleColumns,
  // The brokers `totals` names, in code order.
  brokers: Schema.Array(BrokerCode),
  totals: TotalColumns,
  // Per day: what its rupiah value is multiplied by before an average
  // divides it by adjusted lots, the product of every later applied rights
  // issue's factor. Value sums themselves stay raw.
  averageFactor: Column,
  // Each ex-date from the axis's first day to `to`, in order.
  exDates: Schema.Array(ExDate),
})
export type BrokerInventoryRead = typeof BrokerInventoryRead.Type

// A day the axis shows when it isn't built: a trading day. A year the
// schedule doesn't have yet counts its weekdays.
const tradingDay = (day: WibDate) =>
  isTradingDay(day).pipe(
    Effect.catchTag("ScheduleYearMissing", () =>
      Effect.sync(() => {
        const { weekDay } = DateTime.toPartsUtc(DateTime.makeUnsafe(day))
        return weekDay >= 1 && weekDay <= 5
      })
    )
  )

// Every trading day and built day of first..last, in order. At most 2
// years of days.
const axisDays = Effect.fnUntraced(function* (
  first: WibDate,
  last: WibDate,
  builtDays: ReadonlySet<WibDate>
) {
  const days: Array<WibDate> = []
  for (let day = first; day <= last; day = yield* shiftDay(day, { days: 1 }))
    if (builtDays.has(day) || (yield* tradingDay(day))) days.push(day)
  return days
})

// The range `window` names, clamped: it ends at the newest built day at or
// before its end, or at `today` before any build.
const rangeOf = Effect.fnUntraced(function* (
  window: InventoryWindow,
  newest: WibDate | null,
  today: WibDate
) {
  if ("range" in window) {
    const to = newest ?? today
    return { from: yield* rangeStart(window.range, to), to }
  }
  return yield* customWindow(window.from, window.to, newest)
})

// The range read answers for `today` on Market Live Waves' clock, the
// caller's: today is pending while it is a trading day without a built
// day. See spec apinrdw/kumora#437, "Range".
//
// `code`'s broker inventory read over `window`.
export const brokerInventory = Effect.fnUntraced(function* (
  code: StockCode,
  window: InventoryWindow,
  today: WibDate
) {
  const [{ span, ...read }, actions] = yield* Effect.all(
    [readBuiltRange(code, window, today), readMarkedActions(code, today)],
    { concurrency: "unbounded" }
  )
  const { from, to } = yield* rangeOf(window, span.newest, today)
  const pending =
    span.newest !== today && (yield* tradingDay(today)) ? today : undefined
  const first =
    span.earliest !== null && span.earliest > from ? span.earliest : from
  // The read can start a few days before the range (MOVED_BACK in ./db.ts).
  const inRange = <Row extends { readonly day: WibDate }>(
    rows: ReadonlyArray<Row>
  ) => rows.filter(({ day }) => day >= first)
  const builtDays = inRange(read.builtDays)
  const candles = inRange(read.candles)
  const totals = inRange(read.totals)
  const missingOn = new Map(
    builtDays.map(({ day, missingTrades }) => [day, missingTrades])
  )
  const days =
    span.earliest === null
      ? []
      : yield* axisDays(first, to, new Set(missingOn.keys()))
  const dayIndex = new Map(days.map((day, index) => [day, index]))
  const brokers = [...new Set(totals.map(({ broker }) => broker))].sort()
  const brokerIndex = new Map(brokers.map((broker, index) => [broker, index]))
  // Decision: corporate actions adjust on read, to today's basis
  // (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
  //
  // What `day`'s figures are multiplied by: its prices by every applied
  // action's factor with a later ex-date, its lots divided by the splits' and
  // reverse splits' alone, and its value, for the averages, by the rights
  // issues' alone.
  const factorsOn = (day: WibDate) => {
    let lots = 1
    let rights = 1
    for (const action of actions)
      if (action.status === "applied" && action.exDate > day) {
        if (action.kind === "rights_issue") rights *= action.factor
        else lots *= action.factor
      }
    return { price: lots * rights, lots, rights }
  }
  const factors = new Map(days.map((day) => [day, factorsOn(day)]))
  const factorOf = (day: WibDate) => factors.get(day) ?? factorsOn(day)
  const price = (day: WibDate, figure: number) => figure * factorOf(day).price
  const lots = (day: WibDate, figure: number) => figure / factorOf(day).lots
  return {
    from,
    to,
    earliest: span.earliest ?? undefined,
    pending,
    days,
    built: days.map((day) => missingOn.has(day)),
    missingTrades: days.map((day) => missingOn.get(day) ?? 0),
    candles: {
      day: candles.map(({ day }) => dayIndex.get(day) ?? 0),
      open: candles.map(({ day, open }) => price(day, open)),
      high: candles.map(({ day, high }) => price(day, high)),
      low: candles.map(({ day, low }) => price(day, low)),
      close: candles.map(({ day, close }) => price(day, close)),
      volume: candles.map(({ day, volume }) => lots(day, volume)),
      value: candles.map(({ value }) => value),
      trades: candles.map(({ trades }) => trades),
    },
    brokers,
    totals: {
      day: totals.map(({ day }) => dayIndex.get(day) ?? 0),
      broker: totals.map(({ broker }) => brokerIndex.get(broker) ?? 0),
      investorType: totals.map(({ investorType }) => investorType),
      buyLots: totals.map(({ day, buyLots }) => lots(day, buyLots)),
      buyValue: totals.map(({ buyValue }) => buyValue),
      sellLots: totals.map(({ day, sellLots }) => lots(day, sellLots)),
      sellValue: totals.map(({ sellValue }) => sellValue),
      buyFreq: totals.map(({ buyFreq }) => buyFreq),
      sellFreq: totals.map(({ sellFreq }) => sellFreq),
    },
    averageFactor: days.map((day) => factorOf(day).rights),
    exDates: actions
      .filter(({ exDate }) => exDate >= first && exDate <= to)
      .map((action) => ({
        day: action.exDate,
        kind: action.kind,
        oldShares: action.oldShares,
        newShares: action.newShares,
        state:
          action.status === "held"
            ? ("held" as const)
            : action.factor === 1
              ? ("unadjusted" as const)
              : ("adjusted" as const),
      })),
  } satisfies BrokerInventoryRead
})
