// The register-report parse runs (../disclosures/category-parse-runs.ts): a
// run kind of the disclosure archive, whose bucket never held run records,
// so the cutover import finds none and only marks the kind imported.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { Context } from "effect"

import { type ArchiveSource, dailyRunIdAt } from "../archive/run.ts"
import type { ArchiveWorkflow } from "../archive/workflow.ts"
import { categoryParseRunsOf } from "../disclosures/category-parse-runs.ts"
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
  summaryCounts: {},
  readersPastRetention: {},
  running: runningRegisterReportResult,
} satisfies ArchiveSource<
  RegisterReportTrigger,
  RegisterReportSummary,
  RegisterReportResult
>

export const {
  write: writeRegisterReportRun,
  last: lastRegisterReportRuns,
  recent: recentRegisterReportRuns,
  byId: registerReportRunById,
  start: startRegisterReportRun,
  scheduled: scheduledRegisterReportRun,
} = categoryParseRunsOf(
  "register-report",
  RegisterReportParseWorkflow,
  REGISTER_REPORT_RUNS
)
