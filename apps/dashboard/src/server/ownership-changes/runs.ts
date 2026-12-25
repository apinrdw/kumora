// The ownership-change parse runs (../disclosures/category-parse-runs.ts): a
// run kind of the disclosure archive, as the register-report parse run is.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { Context, Effect } from "effect"

import { readPage } from "../archive/page-read.ts"
import { type ArchiveSource, hourlyRunIdAt } from "../archive/run.ts"
import type { RunView } from "../archive/run-view.ts"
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
  // The parse cron's run and the catch-up cron's, both named by their hour,
  // so the two firing at 14:00 start one run between them.
  runIdAt: hourlyRunIdAt,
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

// Whether the last run ended leaving more: what the catch-up cron starts a
// run on, and what puts the admin's next run within the hour.
export const moreWait = Effect.fnUntraced(function* (
  last: RunView<OwnershipChangeResult> | undefined
) {
  return last !== undefined && !last.inProgress && last.result.more
})

// What each catch-up cron firing runs (schedule.ts): the parse cron's run,
// but only once the last run ended leaving more, so a backlog is read
// hourly and, once read, waits for the parse cron again. A run in progress
// is skipped here, as its start (scheduledRun) would refuse it.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
export const catchUpOwnershipChangeRun = Effect.fnUntraced(function* (
  scheduledTime: number
) {
  const { runs } = yield* readPage(
    { runs: lastOwnershipChangeRuns },
    () => (self) => self
  )
  if (!(yield* moreWait(runs.last)))
    return yield* Effect.logInfo(
      `${OWNERSHIP_CHANGE_RUNS.runName} catch-up skipped: the last run left none waiting`
    )
  yield* scheduledOwnershipChangeRun(scheduledTime)
})
