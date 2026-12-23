// What the forms' rules or Workers AI answer for an ownership change, checked
// by the plain rules: a holder's shares before, plus those bought, minus those sold, give
// or take its other transactions, are its shares after; and every date is a
// real date, no later than the disclosure's. An answer that breaks them keeps
// its rows, marked as not adding up, since a disclosure itself can break them.
// There is no rule between shares and percentages: a rights issue breaks it.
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

const sharesAddUp = Effect.fnUntraced(function* ({
  shares_before,
  shares_after,
  transactions,
}: Report) {
  if (shares_before === null || shares_after === null) return true
  if (transactions.length === 0) return true
  const net = transactions.reduce(
    (sum, { kind, shares }) => sum + SIGN[kind] * (shares ?? 0),
    0
  )
  const other = transactions.reduce(
    (sum, { kind, shares }) => sum + (kind === "other" ? (shares ?? 0) : 0),
    0
  )
  return Math.abs(Math.abs(shares_after - shares_before - net) - other) <= SLACK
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
