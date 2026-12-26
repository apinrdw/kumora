// Insider net buying (GLOSSARY.md), counted from a stock's ownership-change
// reports: the lots each group bought and sold in each period, and for each
// report what was left out and why. One answer, so the Net buying table and
// what the list says of a report can't disagree. Pure: its read is
// server/ownership-changes/net-buying.ts.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import { SHARES_PER_LOT, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { rangeStart, shiftDay } from "../lib/broker-inventory.ts"
import type { HolderKey } from "./holdings.ts"
import { insiderIsPerson } from "./insider-person.ts"
import { purposeGroup } from "./insider-purpose.ts"
import { misfitOf } from "./not-adding-up.ts"
import { type FiledReport, replacements } from "./replaced-reports.ts"

// Why a transaction isn't counted. The first two leave its whole report out;
// "unstated" is a buy or sell that states no shares.
const LeftOutReason = Schema.Literals([
  "not-adding-up",
  "replaced",
  "repo",
  "share-lending",
  "restructuring",
  "pay-in-shares",
  "share-offer",
  "other-transaction",
  "unstated",
])
export type LeftOutReason = typeof LeftOutReason.Type

// A group's insider trades of a period, in today's lots.
const Figures = Schema.Struct({
  bought: Schema.Number,
  sold: Schema.Number,
  // Bought less sold.
  net: Schema.Number,
  // `net` as a % of the stock's listed shares; null when none are stored.
  percent: Schema.NullOr(Schema.Number),
  // The rupiah bought less those sold, of the trades that have a value; null
  // when there are trades and none has one.
  value: Schema.NullOr(Schema.Number),
  // The trades that have none, whose lots count all the same.
  unvalued: Schema.Number,
  // The holders who bought, and who sold.
  buyers: Schema.Number,
  sellers: Schema.Number,
})
export type Figures = typeof Figures.Type

const Row = Schema.Struct({
  // "holder" for the one holder the tab is filtered to, in place of both.
  group: Schema.Literals(["directors", "others", "holder"]),
  threeMonths: Figures,
  year: Figures,
})
export type NetBuyingRow = typeof Row.Type

const NetBuying = Schema.Struct({
  rows: Schema.Array(Row),
  // The reports of the last year with something left out, by each reason
  // they have, reasons with none left out.
  leftOut: Schema.Array(
    Schema.Struct({ reason: LeftOutReason, reports: Schema.Number })
  ),
  // The stock's ownership changes published in the last year that aren't
  // read into the figures yet.
  unread: Schema.Number,
})
export type NetBuying = typeof NetBuying.Type

// A holder's report in an ownership change, its figures as filed.
export interface InsiderReport extends FiledReport {
  // The holder's number in the change, 1 to N.
  readonly number: number
  // The WIB date it was published on.
  readonly day: WibDate
  readonly holder: string
  // Marked a director or commissioner; null when not stated.
  readonly director: boolean | null
  readonly addsUp: boolean
  readonly transactions: ReadonlyArray<{
    readonly kind: "buy" | "sell" | "other"
    readonly shares: number | null
    readonly price: number | null
    readonly date: string | null
    readonly purpose: string | null
  }>
}

// A split or reverse split that adjusts: `factor` multiplies a price before
// its ex-date, and divides lots.
export interface Split {
  readonly exDate: WibDate
  readonly factor: number
}

// What the stock's trades are measured against, each on the basis of its own
// day.
export interface Market {
  // A price a share for each trade day, read by its price window
  // (`priceWindows`); no entry where there is none.
  readonly prices: ReadonlyMap<WibDate, number>
  // The newest monthly listed shares, and the date they are of.
  readonly listed: { readonly shares: number; readonly on: WibDate } | undefined
}

// The days a trade day's market price may come from: `since` up to the day
// before `until`.
export interface PriceWindow {
  readonly day: WibDate
  readonly since: WibDate
  readonly until: WibDate
}

// What was counted of a report, whatever its age.
const Counting = Schema.Struct({
  // Why something of it wasn't, each once; none when all of it was.
  reasons: Schema.Array(LeftOutReason),
  // How many of its transactions were.
  counted: Schema.Number,
  // The day the later report that states it again was published.
  replacedOn: Schema.UndefinedOr(WibDate),
})
export type Counting = typeof Counting.Type

interface Trade {
  readonly kind: "buy" | "sell"
  readonly day: WibDate
  readonly lots: number
  // In rupiah, which no split changes; undefined when its price can't tell.
  readonly value: number | undefined
}

// A report's insider trades, and the days it has something left out on, by
// reason.
interface Judged {
  readonly report: InsiderReport
  readonly group: Exclude<NetBuyingRow["group"], "holder">
  readonly trades: ReadonlyArray<Trade>
  readonly leftOut: ReadonlyMap<LeftOutReason, ReadonlyArray<WibDate>>
}

const isDate = Schema.is(WibDate)

// The day a transaction counts on: its own, or its report's published day
// when it states none, one no calendar has, or one still to come then.
const dayOf = (date: string | null, published: WibDate) =>
  Effect.sync(() =>
    date !== null && date <= published && isDate(date) ? date : published
  )

// Why all of `report` is out; undefined when it isn't. A report marked only
// for a date counts: its shares are right.
const wholeReason = Effect.fnUntraced(function* (
  report: InsiderReport,
  replaced: boolean
): Effect.fn.Return<LeftOutReason | undefined> {
  if (!report.addsUp && (yield* misfitOf(report, report.day))?.of === "shares")
    return "not-adding-up"
  return replaced ? "replaced" : undefined
})

// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
//
// `shares` of `day` in today's lots.
const lotsOn = (shares: number, day: WibDate, splits: ReadonlyArray<Split>) =>
  Effect.sync(() =>
    splits.reduce(
      (lots, { exDate, factor }) => (exDate > day ? lots / factor : lots),
      shares / SHARES_PER_LOT
    )
  )

// The most a price a share is over or under the market's.
const PRICE_RANGE = 10

// The rupiah value of a trade of `shares` at `price` as filed, `market` being
// the stock's price a share then. A price out of the market's range is the
// trade's total when a share of it is in range. A close never stands in for
// the price filed.
const valueOf = (
  shares: number,
  price: number | null,
  market: number | undefined
) =>
  Effect.sync(() => {
    if (price === null || market === undefined) return undefined
    const inRange = (each: number) =>
      each > 0 && each * PRICE_RANGE >= market && each <= market * PRICE_RANGE
    if (inRange(price)) return shares * price
    return inRange(price / shares) ? price : undefined
  })

// The insider trade a transaction of `day` is, or why it is none.
const tradeOf = Effect.fnUntraced(function* (
  { kind, shares, price, purpose }: InsiderReport["transactions"][number],
  day: WibDate,
  splits: ReadonlyArray<Split>,
  prices: Market["prices"]
): Effect.fn.Return<Trade | LeftOutReason> {
  if (kind === "other") return "other-transaction"
  const group = yield* purposeGroup(purpose)
  if (group !== undefined) return group
  if (shares === null || shares <= 0) return "unstated"
  return {
    kind,
    day,
    lots: yield* lotsOn(shares, day, splits),
    value: yield* valueOf(shares, price, prices.get(day)),
  }
})

const groupOf = Effect.fnUntraced(function* (report: InsiderReport) {
  return report.director === true && (yield* insiderIsPerson(report.holder))
    ? ("directors" as const)
    : ("others" as const)
})

const judge = Effect.fnUntraced(function* (
  report: InsiderReport,
  replaced: boolean,
  splits: ReadonlyArray<Split>,
  prices: Market["prices"]
): Effect.fn.Return<Judged> {
  const group = yield* groupOf(report)
  const whole = yield* wholeReason(report, replaced)
  const days = yield* Effect.forEach(report.transactions, ({ date }) =>
    dayOf(date, report.day)
  )
  // With no transaction, it is out on its published day.
  if (whole !== undefined)
    return {
      report,
      group,
      trades: [],
      leftOut: new Map([[whole, days.length === 0 ? [report.day] : days]]),
    }
  const trades: Array<Trade> = []
  const leftOut = new Map<LeftOutReason, Array<WibDate>>()
  for (const [index, transaction] of report.transactions.entries()) {
    const day = days[index] ?? report.day
    const judged = yield* tradeOf(transaction, day, splits, prices)
    if (typeof judged !== "string") trades.push(judged)
    else if (leftOut.get(judged)?.push(day) === undefined)
      leftOut.set(judged, [day])
  }
  return { report, group, trades, leftOut }
})

// Lots to their hundredths, a share.
const rounded = (lots: number) =>
  Effect.succeed(Math.round(lots * SHARES_PER_LOT) / SHARES_PER_LOT)

// The net value of `trades` in whole rupiah, and how many have none.
const valueOfAll = (trades: ReadonlyArray<Trade>) =>
  Effect.sync(() => {
    let value = 0
    let unvalued = 0
    for (const trade of trades)
      if (trade.value === undefined) unvalued += 1
      else value += trade.kind === "buy" ? trade.value : -trade.value
    const none = trades.length > 0 && unvalued === trades.length
    return { value: none ? null : Math.round(value), unvalued }
  })

// The trades of `reports` on or after `from`, over `listed` lots.
const figuresOf = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Judged>,
  from: WibDate,
  listed: number
): Effect.fn.Return<Figures> {
  const lots = { buy: 0, sell: 0 }
  const counted: Array<Trade> = []
  const holders = { buy: new Set<string>(), sell: new Set<string>() }
  for (const { report, trades } of reports)
    for (const trade of trades)
      if (trade.day >= from) {
        counted.push(trade)
        lots[trade.kind] += trade.lots
        holders[trade.kind].add(report.holderKey)
      }
  const net = yield* rounded(lots.buy - lots.sell)
  return {
    bought: yield* rounded(lots.buy),
    sold: yield* rounded(lots.sell),
    net,
    percent: listed > 0 ? (net * 100) / listed : null,
    ...(yield* valueOfAll(counted)),
    buyers: holders.buy.size,
    sellers: holders.sell.size,
  }
})

// The first day of the last year ending on `today`, the longer period.
export const yearStart = (today: WibDate) => rangeStart("1Y", today)

// The days either side of a trade's own a market price may come from.
const PRICE_DAYS = 30

// PRICE_DAYS either side of `day`, cut at the splits around it: a price
// across one is on another basis.
const windowOf = Effect.fnUntraced(function* (
  day: WibDate,
  splits: ReadonlyArray<Split>
) {
  let since = yield* shiftDay(day, { days: -PRICE_DAYS })
  let until = yield* shiftDay(day, { days: PRICE_DAYS + 1 })
  for (const { exDate } of splits)
    if (exDate <= day) since = exDate > since ? exDate : since
    else until = exDate < until ? exDate : until
  return { day, since, until } satisfies PriceWindow
})

// The price window of each day in the last year that has a trade with a price
// to check.
export const priceWindows = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Pick<InsiderReport, "day" | "transactions">>,
  splits: ReadonlyArray<Split>,
  today: WibDate
) {
  const year = yield* yearStart(today)
  const days = new Set<WibDate>()
  for (const report of reports)
    for (const transaction of report.transactions) {
      const day = yield* dayOf(transaction.date, report.day)
      if (day < year || days.has(day) || (transaction.price ?? 0) <= 0) continue
      const trade = yield* tradeOf(transaction, day, splits, new Map())
      if (typeof trade !== "string") days.add(day)
    }
  return yield* Effect.forEach(days, (day) => windowOf(day, splits))
})

// The net buying of `reports`, all of one stock published up to `today`, and
// what was left out of each. Reports from before the last year are matched
// and judged with the rest, and are in no figure. With `holder`, a holder key,
// the figures and what was left out are that holder's alone, in one row.
export const countNetBuying = Effect.fnUntraced(function* (
  reports: ReadonlyArray<InsiderReport>,
  splits: ReadonlyArray<Split>,
  { prices, listed }: Market,
  today: WibDate,
  holder?: HolderKey
) {
  const replacedBy = yield* replacements(reports)
  const judged = yield* Effect.forEach(reports, (report) =>
    judge(report, replacedBy.has(report), splits, prices)
  )
  const shown =
    holder === undefined
      ? judged
      : judged.filter(({ report }) => report.holderKey === holder)
  const year = yield* yearStart(today)
  const threeMonths = yield* rangeStart("3M", today)
  const listedLots =
    listed === undefined ? 0 : yield* lotsOn(listed.shares, listed.on, splits)
  const rows = yield* Effect.forEach(
    holder === undefined
      ? (["directors", "others"] as const)
      : (["holder"] as const),
    Effect.fnUntraced(function* (group) {
      const own =
        group === "holder"
          ? shown
          : shown.filter((each) => each.group === group)
      return {
        group,
        threeMonths: yield* figuresOf(own, threeMonths, listedLots),
        year: yield* figuresOf(own, year, listedLots),
      } satisfies NetBuyingRow
    })
  )
  const leftOut = LeftOutReason.literals.flatMap((reason) => {
    const left = shown.filter((each) =>
      each.leftOut.get(reason)?.some((day) => day >= year)
    )
    return left.length === 0 ? [] : [{ reason, reports: left.length }]
  })
  return {
    rows,
    leftOut,
    reports: judged.map(({ report, trades, leftOut: left }) => ({
      report,
      counting: {
        reasons: [...left.keys()],
        counted: trades.length,
        replacedOn: replacedBy.get(report)?.day,
      } satisfies Counting,
    })),
  }
})
