// The register-report parse runs on the shared run machinery
// (src/server/archive/): rows in ArchiveDb, starts and last run. They are a run kind of
// the disclosure archive, whose bucket never held run records, so the cutover
// import finds none and only marks the kind imported.
import { Context } from "effect"

import type { Rows } from "../archive/page-read.ts"
import { type ArchiveSource, dailyRunIdAt, type RunId } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { lastRunRead, scheduledRun, startRunOf } from "../archive/runs.ts"
import { type ArchiveWorkflow, onWorkflow } from "../archive/workflow.ts"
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

const lastRun = lastRunRead(REGISTER_REPORT_RUNS)

// The last run, for the admin page: undefined before any run.
export const lastRegisterReportRun = {
  ...lastRun,
  read: (rows: ReadonlyArray<Rows>) => onParseWorkflow(lastRun.read(rows)),
}

export const startRegisterReportRun = (
  id: RunId,
  trigger: RegisterReportTrigger
) => onParseWorkflow(startRunOf(REGISTER_REPORT_RUNS, id, trigger))

// What each parse cron firing runs (../shareholding/parse-runs.ts): one run a
// day, named after its scheduled date (UTC), unless a run is still in
// progress.
export const scheduledRegisterReportRun = (scheduledTime: number) =>
  onParseWorkflow(scheduledRun(REGISTER_REPORT_RUNS, scheduledTime))
