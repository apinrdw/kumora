// The ownership-change parse runs (../disclosures/category-parse-runs.ts): a
// run kind of the disclosure archive, as the register-report parse run is.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { Context, Effect } from "effect"

import { type ArchiveSource, dailyRunIdAt } from "../archive/run.ts"
import type { ArchiveWorkflow } from "../archive/workflow.ts"
import { categoryParseRunsOf } from "../disclosures/category-parse-runs.ts"
import {
  OwnershipChangeResult,
  OwnershipChangeSummary,
  OwnershipChangeTrigger,
  runningOwnershipChangeResult,
} from "./run-result.ts"

// The ownership-change parse run's Workflow, OWNERSHIP_CHANGE_PARSE
// (alchemy.run.ts).
export class OwnershipChangeParseWorkflow extends Context.Service<
  OwnershipChangeParseWorkflow,
  Context.Service.Shape<typeof ArchiveWorkflow>
>()("dashboard/ownership-changes/OwnershipChangeParseWorkflow") {}

const OWNERSHIP_CHANGE_RUNS = {
  runName: "Ownership-change parse run",
  archive: "disclosure",
  runKind: "parse-ownership-change",
  runsPrefix: "parse-runs/ownership-change/",
  triggers: OwnershipChangeTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: OwnershipChangeResult,
  summary: OwnershipChangeSummary,
  summaryCounts: {},
  readersPastRetention: {},
  running: runningOwnershipChangeResult,
} satisfies ArchiveSource<
  OwnershipChangeTrigger,
  OwnershipChangeSummary,
  OwnershipChangeResult
>

export const {
  write: writeOwnershipChangeRun,
  last: lastOwnershipChangeRuns,
  recent: recentOwnershipChangeRuns,
  byId: ownershipChangeRunById,
  start: startOwnershipChangeRun,
  scheduled: scheduledOwnershipChangeRun,
} = categoryParseRunsOf(
  "ownership-change",
  OwnershipChangeParseWorkflow,
  OWNERSHIP_CHANGE_RUNS
)

export const catchUpOwnershipChangeRun = (_scheduledTime: number) => Effect.void
