// The register-report parse runs on the shared run machinery
// (src/server/archive/): rows in ArchiveDb, starts and last run. They are a run kind of
// the disclosure archive, whose bucket never held run records, so the cutover
// import finds none and only marks the kind imported.
import { Context, type DateTime, Effect } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import type { PageRead, Rows } from "../archive/page-read.ts"
import { type ArchiveSource, dailyRunIdAt, type RunId } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import {
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { type ArchiveWorkflow, onWorkflow } from "../archive/workflow.ts"
import { isParsing } from "../disclosures/parsed-categories.ts"
import {
  RegisterReportResult,
  RegisterReportSummary,
  RegisterReportTrigger,
  runningRegisterReportResult,
} from "./run-result.ts"

// The register-report parse run's Workflow, REGISTER_REPORT_PARSE
// (alchemy.run.ts).
export class RegisterReportParseWorkflow extends Context.Service<
  RegisterReportParseWorkflow,
  Context.Service.Shape<typeof ArchiveWorkflow>
>()("dashboard/register-reports/RegisterReportParseWorkflow") {}

const onParseWorkflow = onWorkflow(RegisterReportParseWorkflow)

const REGISTER_REPORT_RUNS = {
  runName: "Register-report parse run",
  archive: "disclosure",
  runKind: "parse-register-report",
  runsPrefix: "parse-runs/register-report/",
  triggers: RegisterReportTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: RegisterReportResult,
  summary: RegisterReportSummary,
  summaryCounts: {},
  readersPastRetention: {},
  running: runningRegisterReportResult,
} satisfies ArchiveSource<
  RegisterReportTrigger,
  RegisterReportSummary,
  RegisterReportResult
>

export const writeRegisterReportRun = (result: RegisterReportResult) =>
  writeRunRow(REGISTER_REPORT_RUNS, result)

// `read` with the run's own Workflow as its ArchiveWorkflow.
const onOwn = <Kinds, A, E>(
  read: Omit<PageRead<A, E, ArchiveWorkflow>, "kinds"> & {
    readonly kinds: Kinds
  }
) => ({
  ...read,
  read: (rows: ReadonlyArray<Rows>) => onParseWorkflow(read.read(rows)),
})

// The last run and the last finished one, for the admin page.
export const lastRegisterReportRuns = onOwn(lastRunsRead(REGISTER_REPORT_RUNS))

// The runs started in the 30 days to `now`, newest first, for the run log.
export const recentRegisterReportRuns = (now: DateTime.Utc) =>
  onOwn(recentRunsRead(REGISTER_REPORT_RUNS, now))

// The run with `id`, for the run log to open: undefined without one.
export const registerReportRunById = (id: RunId) =>
  onOwn(runRead(REGISTER_REPORT_RUNS, id))

export const startRegisterReportRun = (
  id: RunId,
  trigger: RegisterReportTrigger
) => onParseWorkflow(startRunOf(REGISTER_REPORT_RUNS, id, trigger))

// What each parse cron firing runs (../shareholding/parse-runs.ts): one run a
// day, named after its scheduled date (UTC), unless a run is still in
// progress or an admin turned parsing register reports off.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
export const scheduledRegisterReportRun = Effect.fnUntraced(function* (
  scheduledTime: number
) {
  if (!(yield* isParsing("register-report")))
    return yield* Effect.logInfo(
      `${REGISTER_REPORT_RUNS.runName} skipped: parsing register reports is off`
    )
  yield* onParseWorkflow(scheduledRun(REGISTER_REPORT_RUNS, scheduledTime))
})
