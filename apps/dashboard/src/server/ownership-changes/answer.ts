// What the forms' rules or Workers AI answer for an ownership change, checked
// by the plain rules: a holder's shares before, plus those bought, minus
// those sold, plus or minus each of its other transactions, either way, are
// its shares after, so with no transaction they're the same, unless shares
// before or after, or a transaction's, go unstated; and every date is a
// real date, no later than the disclosure's. An answer that breaks them
// keeps its rows, marked as not adding up, since a disclosure itself can
// break them. There is no rule between shares and percentages: a rights
// issue breaks it.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import type { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

const Num = Schema.NullOr(Schema.Finite)

const Transaction = Schema.Struct({
  kind: Schema.Literals(["buy", "sell", "other"]),
  ownership: Schema.NullOr(Schema.Literals(["direct", "indirect"])),
  shares: Num,
  price_rp: Num,
  date: Schema.NullOr(Schema.String),
  purpose: Schema.NullOr(Schema.String),
})

const Report = Schema.Struct({
  holder: Schema.String,
  stock_code: Schema.NullOr(Schema.String),
  is_director_or_commissioner: Schema.NullOr(Schema.Boolean),
  shares_before: Num,
  shares_after: Num,
  voting_pct_before: Num,
  voting_pct_after: Num,
  transactions: Schema.Array(Transaction),
})
export type Report = typeof Report.Type

const Answer = Schema.Struct({ reports: Schema.Array(Report) })

const AnswerJson = Schema.fromJsonString(Answer)

// A holder's report and whether it adds up.
export interface CheckedReport extends Report {
  readonly addsUp: boolean
}

// The reports of `text`; none when it isn't the schema's answer.
export const answerOf = Effect.fnUntraced(function* (text: string | null) {
  return text === null
    ? Option.none()
    : Schema.decodeUnknownOption(AnswerJson)(text)
})

// Whether the answer states any number of shares: a cover letter's has none.
export const hasFigures = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Report>
) {
  return reports.some(
    (report) =>
      report.shares_before !== null ||
      report.shares_after !== null ||
      report.transactions.some(({ shares }) => shares !== null)
  )
})

// Shares are whole, but Workers AI answers numbers: half a share is the
// slack.
const SLACK = 0.5

const SIGN = { buy: 1, sell: -1, other: 0 } as const

// The most other transactions whose directions are tried, 2 ** 12 = 4,096
// ways. A form doesn't say which way an other transaction goes, and a
// report can hold some of each, so the shares add up when any direction of
// each makes them. Past this many, which way they go can't be told in
// reasonable time: the report is taken as adding up, unknown, never marked.
export const MAX_OTHERS_SIGNED = 12

const sharesAddUp = Effect.fnUntraced(function* ({
  shares_before,
  shares_after,
  transactions,
}: Report) {
  if (shares_before === null || shares_after === null) return true
  // A transaction of unstated shares could make up any difference.
  const stated = transactions.flatMap(({ kind, shares }) =>
    shares === null ? [] : [{ kind, shares }]
  )
  if (stated.length < transactions.length) return true
  const others = stated.flatMap(({ kind, shares }) =>
    kind === "other" ? [shares] : []
  )
  if (others.length > MAX_OTHERS_SIGNED) return true
  const left = stated.reduce(
    (sum, { kind, shares }) => sum - SIGN[kind] * shares,
    shares_after - shares_before
  )
  // Every sum of the others, each taken in or out.
  const sums = others.reduce<ReadonlyArray<number>>(
    (reached, shares) => reached.flatMap((sum) => [sum + shares, sum - shares]),
    [0]
  )
  return sums.some((sum) => Math.abs(left - sum) <= SLACK)
})

const DATE = /^(\d{4})-(\d\d)-(\d\d)$/

const isRealDate = Effect.fnUntraced(function* (
  date: string,
  through: WibDate
) {
  const [, year, month, day] = DATE.exec(date) ?? []
  if (year === undefined) return false
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return (
    at.getUTCFullYear() === Number(year) &&
    at.getUTCMonth() === Number(month) - 1 &&
    at.getUTCDate() === Number(day) &&
    date <= through
  )
})

// Each report, checked, of a disclosure published on `day`.
export const checked = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Report>,
  day: WibDate
) {
  return yield* Effect.forEach(reports, (report) =>
    Effect.gen(function* () {
      const dates = yield* Effect.forEach(report.transactions, ({ date }) =>
        date === null ? Effect.succeed(true) : isRealDate(date, day)
      )
      return {
        ...report,
        addsUp: (yield* sharesAddUp(report)) && dates.every(Boolean),
      } satisfies CheckedReport
    })
  )
})
