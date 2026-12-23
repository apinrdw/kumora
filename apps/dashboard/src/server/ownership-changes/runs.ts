// The ownership-change parse runs on the shared run machinery
// (src/server/archive/): rows in ArchiveDb, starts and last run, a run kind
// of the disclosure archive as the register-report parse run is.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { Context, type DateTime, Effect } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import { type ArchiveSource, dailyRunIdAt, type RunId } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import {
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import {
  type ArchiveWorkflow,
  onWorkflow,
  readOnWorkflow,
} from "../archive/workflow.ts"
import { isParsing } from "../disclosures/parsed-categories.ts"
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

const onParseWorkflow = onWorkflow(OwnershipChangeParseWorkflow)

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

export const writeOwnershipChangeRun = (result: OwnershipChangeResult) =>
  writeRunRow(OWNERSHIP_CHANGE_RUNS, result)

// A read with the run's own Workflow as its ArchiveWorkflow.
const onOwn = readOnWorkflow(OwnershipChangeParseWorkflow)

// The last run and the last finished one, for the admin page.
export const lastOwnershipChangeRuns = onOwn(
  lastRunsRead(OWNERSHIP_CHANGE_RUNS)
)

// The runs started in the 30 days to `now`, newest first, for the run log.
export const recentOwnershipChangeRuns = (now: DateTime.Utc) =>
  onOwn(recentRunsRead(OWNERSHIP_CHANGE_RUNS, now))

// The run with `id`, for the run log to open: undefined without one.
export const ownershipChangeRunById = (id: RunId) =>
  onOwn(runRead(OWNERSHIP_CHANGE_RUNS, id))

export const startOwnershipChangeRun = (
  id: RunId,
  trigger: OwnershipChangeTrigger
) => onParseWorkflow(startRunOf(OWNERSHIP_CHANGE_RUNS, id, trigger))

// What each parse cron firing runs (../shareholding/parse-runs.ts): one run a
// day, named after its scheduled date (UTC), unless a run is still in
// progress or parsing ownership changes is off, as it starts.
export const scheduledOwnershipChangeRun = Effect.fnUntraced(function* (
  scheduledTime: number
) {
  if (!(yield* isParsing("ownership-change")))
    return yield* Effect.logInfo(
      `${OWNERSHIP_CHANGE_RUNS.runName} skipped: parsing ownership changes is off`
    )
  yield* onParseWorkflow(scheduledRun(OWNERSHIP_CHANGE_RUNS, scheduledTime))
})
