// Whether a holder's report in an ownership change adds up and, when it
// doesn't, why, in one phrase of what its figures show. Its shares before,
// plus those bought, minus those sold, plus or minus each of its other
// transactions, either way, are its shares after, so with no transaction
// they're the same, unless shares before or after, or a transaction's, go
// unstated; and every date is a real date, no later than the disclosure's.
// The mark is this having a reason, so the two can't disagree.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { plain } from "../lib/format.ts"

export interface ReportedChange {
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  readonly transactions: ReadonlyArray<{
    readonly kind: "buy" | "sell" | "other"
    readonly shares: number | null
    // YYYY-MM-DD when it's a real date.
    readonly date: string | null
  }>
}

// Shares are whole, but Workers AI answers numbers: half a share is the
// slack.
const SLACK = 0.5

// The most other transactions whose directions are tried, 2 ** 12 = 4,096
// ways. A form doesn't say which way an other transaction goes, and a
// report can hold some of each, so the shares add up when any direction of
// each makes them. Past this many, which way they go can't be told in
// reasonable time: the report is taken as adding up, unknown, never marked.
export const MAX_OTHERS_SIGNED = 12

// A report's figures, all of them stated.
interface Figures {
  readonly before: number
  readonly after: number
  readonly buys: ReadonlyArray<number>
  readonly sells: ReadonlyArray<number>
  readonly others: ReadonlyArray<number>
}

// None when a figure goes unstated: a transaction of unstated shares could
// make up any difference.
const figuresOf = Effect.fnUntraced(function* ({
  sharesBefore,
  sharesAfter,
  transactions,
}: ReportedChange): Effect.fn.Return<Figures | null> {
  if (sharesBefore === null || sharesAfter === null) return null
  const listed = { buy: [], sell: [], other: [] } as Record<
    ReportedChange["transactions"][number]["kind"],
    Array<number>
  >
  for (const { kind, shares } of transactions) {
    if (shares === null) return null
    listed[kind].push(shares)
  }
  return {
    before: sharesBefore,
    after: sharesAfter,
    buys: listed.buy,
    sells: listed.sell,
    others: listed.other,
  }
})

const total = Effect.fnUntraced(function* (shares: ReadonlyArray<number>) {
  return shares.reduce((sum, each) => sum + each, 0)
})

// The shares bought less those sold.
const netOf = Effect.fnUntraced(function* ({ buys, sells }: Figures) {
  return (yield* total(buys)) - (yield* total(sells))
})

// The least that any directions of the other transactions leave between the
// holding's change and the transactions.
const gapOf = Effect.fnUntraced(function* (figures: Figures) {
  const { before, after, others } = figures
  // Every sum of the others, each taken in or out.
  const sums = others.reduce<ReadonlyArray<number>>(
    (reached, shares) => reached.flatMap((sum) => [sum + shares, sum - shares]),
    [0]
  )
  const left = after - before - (yield* netOf(figures))
  return sums.reduce(
    (least, sum) => Math.min(least, Math.abs(left - sum)),
    Infinity
  )
})

const same = Effect.fnUntraced(function* (a: number, b: number) {
  return Math.abs(a - b) <= SLACK
})

// "3,575,400 bought", both ways as their net, and "2,000 listed as other".
const listedText = Effect.fnUntraced(function* (figures: Figures) {
  const { buys, sells, others } = figures
  const net = yield* netOf(figures)
  const parts: Array<string> = []
  if (buys.length > 0 && sells.length > 0)
    parts.push(
      (yield* same(net, 0))
        ? "as much bought as sold"
        : `net ${yield* plain(Math.abs(net))} ${net > 0 ? "bought" : "sold"}`
    )
  else if (buys.length > 0)
    parts.push(`${yield* plain(yield* total(buys))} bought`)
  else if (sells.length > 0)
    parts.push(`${yield* plain(yield* total(sells))} sold`)
  if (others.length > 0)
    parts.push(`${yield* plain(yield* total(others))} listed as other`)
  return parts.length === 0 ? "no transaction listed" : parts.join(", ")
})

// What the amount listed, `size` shares in all, is to the holding: the
// holding itself or, going the way it went, exactly 10 or 100 times its
// change.
const likeness = Effect.fnUntraced(function* (
  { before, after }: Figures,
  size: number,
  sameWay: boolean
) {
  if (yield* same(size, 0)) return null
  if (yield* same(size, after)) return "the same as the holding after"
  if (yield* same(size, before)) return "the same as the holding before"
  if (!sameWay) return null
  const change = Math.abs(after - before)
  for (const times of [10, 100]) {
    if (yield* same(size * times, change)) return `${times} times less`
    if (yield* same(size, change * times)) return `${times} times more`
  }
  return null
})

// What stands out in the amount listed: it goes the other way, or it is like
// the holding. Buys and sells beside other transactions make no one amount.
const oddityOf = Effect.fnUntraced(function* (figures: Figures) {
  const { before, after, buys, sells, others } = figures
  const change = after - before
  const net = yield* netOf(figures)
  if (others.length === 0)
    return (yield* same(change, -net))
      ? "the same amount the other way"
      : yield* likeness(figures, Math.abs(net), change > 0 === net > 0)
  return buys.length + sells.length === 0
    ? yield* likeness(figures, yield* total(others), true)
    : null
})

const gapText = Effect.fnUntraced(function* (
  { buys, sells, others }: Figures,
  gap: number
) {
  const shares = yield* plain(gap)
  // One other transaction alone is nearest the way the holding went.
  const either =
    others.length > 1 || (others.length === 1 && buys.length + sells.length > 0)
  return `a gap of ${either ? "at least " : ""}${shares} ${shares === "1" ? "share" : "shares"}`
})

// Why the shares don't add up, the most telling first: the holding is
// unchanged, no transaction is listed, the amount goes the other way, it is
// the holding's, it is 10 or 100 times off, or else the gap.
const sharesReason = Effect.fnUntraced(function* (
  report: ReportedChange
): Effect.fn.Return<string | null> {
  const figures = yield* figuresOf(report)
  if (figures === null || figures.others.length > MAX_OTHERS_SIGNED) return null
  const gap = yield* gapOf(figures)
  if (gap <= SLACK) return null
  const { before, after } = figures
  const listed = yield* listedText(figures)
  if (yield* same(before, after))
    return `Holding unchanged at ${yield* plain(after)}; ${listed}`
  const change = `Holding ${after > before ? "rises" : "falls"} ${yield* plain(Math.abs(after - before))}; ${listed}`
  if (report.transactions.length === 0) return change
  return `${change}, ${(yield* oddityOf(figures)) ?? (yield* gapText(figures, gap))}`
})

const DATE = /^(\d{4})-(\d\d)-(\d\d)$/

const isRealDate = Effect.fnUntraced(function* (date: string) {
  const [, year, month, day] = DATE.exec(date) ?? []
  if (year === undefined) return false
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return (
    at.getUTCFullYear() === Number(year) &&
    at.getUTCMonth() === Number(month) - 1 &&
    at.getUTCDate() === Number(day)
  )
})

// Why the first date that breaks the rule does.
const dateReason = Effect.fnUntraced(function* (
  { transactions }: ReportedChange,
  day: WibDate
): Effect.fn.Return<string | null> {
  for (const { date } of transactions) {
    if (date === null) continue
    if (!(yield* isRealDate(date)))
      return `A transaction is dated "${date}", not a real date`
    if (date > day)
      return `A transaction is dated ${date}, after the disclosure on ${day}`
  }
  return null
})

// Which of a report's figures contradict each other, and why.
export interface Misfit {
  readonly of: "shares" | "date"
  readonly reason: string
}

// What of a holder's report in a disclosure of `day` doesn't add up; null
// when it does. The shares come before a date: they are what a change
// reports.
export const misfitOf = Effect.fnUntraced(function* (
  report: ReportedChange,
  day: WibDate
): Effect.fn.Return<Misfit | null> {
  const shares = yield* sharesReason(report)
  if (shares !== null) return { of: "shares", reason: shares }
  const date = yield* dateReason(report, day)
  return date === null ? null : { of: "date", reason: date }
})

// Why a holder's report in a disclosure of `day` doesn't add up; null when
// it does.
export const notAddingUp = Effect.fnUntraced(function* (
  report: ReportedChange,
  day: WibDate
) {
  return (yield* misfitOf(report, day))?.reason ?? null
})
