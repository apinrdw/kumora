// A register-report parse run's result: written to its ArchiveDb row while it
// runs and when it ends, and returned as the Workflow instance's output.
import { StockCode } from "@workspace/relay"
import { DateTime, Effect, Schema, Struct } from "effect"

import { type Run, RunId, RunOutcome, type RunParams } from "../archive/run.ts"
import { DisclosureKey } from "../disclosures/key.ts"

export const RegisterReportTrigger = Schema.Literals(["cron", "admin"])
export type RegisterReportTrigger = typeof RegisterReportTrigger.Type

// What `create` passes the Workflow (REGISTER_REPORT_PARSE in alchemy.run.ts).
export type RegisterReportParams = RunParams<RegisterReportTrigger>

// A report that couldn't be parsed. Its message never quotes the report,
// which holds home addresses.
const ReportFailure = Schema.Struct({
  disclosure: DisclosureKey,
  // Null when IDX names none, or the report wasn't reached.
  stockCode: Schema.NullOr(StockCode),
  // At most MAX_RUN_ERROR_LENGTH characters.
  message: Schema.String,
})
export type ReportFailure = typeof ReportFailure.Type

export const RegisterReportResult = Schema.Struct({
  id: RunId,
  trigger: RegisterReportTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // Register reports parsed.
  reportsParsed: Schema.Number,
  // Register reports of a period before the ultimate-beneficial-owner table's first,
  // and files under another title that aren't register reports.
  reportsPassedOver: Schema.Number,
  // Register reports that couldn't be parsed; any makes the run partial.
  reportsFailed: Schema.Number,
  // The first MAX_FAILURES_SHOWN of them.
  failures: Schema.Array(ReportFailure),
  // Whether it left reports for the next run, past MAX_REPORTS_PER_RUN.
  more: Schema.Boolean,
  // At most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
})
export type RegisterReportResult = typeof RegisterReportResult.Type

// A run as the run log shows it.
export const RegisterReportSummary = RegisterReportResult.mapFields(
  Struct.pick([
    "id",
    "trigger",
    "startedAt",
    "finishedAt",
    "outcome",
    "reportsParsed",
    "reportsFailed",
  ])
)
export type RegisterReportSummary = typeof RegisterReportSummary.Type

export const runningRegisterReportResult = Effect.fnUntraced(function* (
  run: Run<RegisterReportTrigger>
) {
  return RegisterReportResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    reportsParsed: 0,
    reportsPassedOver: 0,
    reportsFailed: 0,
    failures: [],
    more: false,
    error: null,
  })
})
