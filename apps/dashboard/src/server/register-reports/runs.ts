// The register-report parse runs on the shared run machinery
// (src/server/archive/): rows in ArchiveDb and starts. They are a run kind of
// the disclosure archive, whose bucket never held run records, so the cutover
// import finds none and only marks the kind imported.
import { Context, Effect } from "effect"

import { type ArchiveSource, dailyRunIdAt } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { scheduledRun } from "../archive/runs.ts"
import { ArchiveWorkflow } from "../archive/workflow.ts"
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

const REGISTER_REPORT_RUNS = {
  runName: "Register-report parse run",
  archive: "disclosure",
  runKind: "parse-register-report",
  runsPrefix: "parse-runs/register-report/",
  triggers: RegisterReportTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: RegisterReportResult,
  summary: RegisterReportSummary,
  readersPastRetention: {},
  running: runningRegisterReportResult,
} satisfies ArchiveSource<
  RegisterReportTrigger,
  RegisterReportSummary,
  RegisterReportResult
>

export const writeRegisterReportRun = (result: RegisterReportResult) =>
  writeRunRow(REGISTER_REPORT_RUNS, result)

// What each parse cron firing runs (../shareholding/parse-runs.ts): one run a
// day, named after its scheduled date (UTC), unless a run is still in
// progress.
export const scheduledRegisterReportRun = (scheduledTime: number) =>
  scheduledRun(REGISTER_REPORT_RUNS, scheduledTime).pipe(
    Effect.provideServiceEffect(
      ArchiveWorkflow,
      Effect.service(RegisterReportParseWorkflow)
    )
  )
