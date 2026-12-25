// What the forms' rules or Workers AI answer for an ownership change, checked
// by the plain rules for its shares and dates (`notAddingUp`, which also
// says why). An answer that breaks them keeps its rows, marked as not adding
// up, since a disclosure itself can break them. There is no rule between
// shares and percentages: a rights issue breaks it.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import type { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import { notAddingUp } from "../../domain/not-adding-up.ts"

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

// Each report, checked, of a disclosure published on `day`.
export const checked = Effect.fnUntraced(function* (
  reports: ReadonlyArray<Report>,
  day: WibDate
) {
  return yield* Effect.forEach(reports, (report) =>
    Effect.map(
      notAddingUp(
        {
          sharesBefore: report.shares_before,
          sharesAfter: report.shares_after,
          transactions: report.transactions,
        },
        day
      ),
      (why): CheckedReport => ({ ...report, addsUp: why === null })
    )
  )
})
