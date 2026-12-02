// The profile snapshot runs on the shared run machinery (src/server/archive/):
// rows in ArchiveDb, starts and last run. They are a run kind of the shareholding
// archive, IDX's, whose bucket the cutover import lists: it never held a
// profile snapshot run's record, so the import only marks the kind imported.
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
import {
  ProfileSnapshotResult,
  ProfileSnapshotSummary,
  ProfileSnapshotTrigger,
  runningProfileSnapshot,
} from "./run-result.ts"

// The run's Workflow, as its own service: the admin page holds other runs'
// Workflows beside it.
export class ProfileSnapshotWorkflow extends Context.Service<
  ProfileSnapshotWorkflow,
  Context.Service.Shape<typeof ArchiveWorkflow>
>()("dashboard/profile-snapshots/ProfileSnapshotWorkflow") {}

const onSnapshotWorkflow = onWorkflow(ProfileSnapshotWorkflow)

const PROFILE_SNAPSHOT_RUNS = {
  runName: "Profile snapshot run",
  archive: "shareholding",
  runKind: "profile-snapshot",
  runsPrefix: "profile-snapshot-runs/",
  triggers: ProfileSnapshotTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: ProfileSnapshotResult,
  summary: ProfileSnapshotSummary,
  summaryCounts: { failureCount: "failures", keptCount: "kept" },
  readersPastRetention: {},
  running: runningProfileSnapshot,
} satisfies ArchiveSource<
  ProfileSnapshotTrigger,
  ProfileSnapshotSummary,
  ProfileSnapshotResult
>

export const writeProfileSnapshotRun = (result: ProfileSnapshotResult) =>
  writeRunRow(PROFILE_SNAPSHOT_RUNS, result)

// `read` with the run's own Workflow as its ArchiveWorkflow.
const onOwn = <Kinds, A, E>(
  read: Omit<PageRead<A, E, ArchiveWorkflow>, "kinds"> & {
    readonly kinds: Kinds
  }
) => ({
  ...read,
  read: (rows: ReadonlyArray<Rows>) => onSnapshotWorkflow(read.read(rows)),
})

// The last run and the last finished one, for the admin page.
export const lastProfileSnapshotRuns = onOwn(
  lastRunsRead(PROFILE_SNAPSHOT_RUNS)
)

// The runs started in the 30 days to `now`, newest first, for the day log.
export const recentProfileSnapshotRuns = (now: DateTime.Utc) =>
  onOwn(recentRunsRead(PROFILE_SNAPSHOT_RUNS, now))

// The run with `id`, for the day log to open: undefined without one.
export const profileSnapshotRunById = (id: RunId) =>
  onOwn(runRead(PROFILE_SNAPSHOT_RUNS, id))

export const startProfileSnapshotRun = (
  id: RunId,
  trigger: ProfileSnapshotTrigger
) => onSnapshotWorkflow(startRunOf(PROFILE_SNAPSHOT_RUNS, id, trigger))

// What the cron's firing runs (`runProfileSnapshotCron`, cron.ts): a run
// named after its day, unless a run is still in progress.
export const scheduledProfileSnapshotRun = Effect.fn(
  "scheduledProfileSnapshotRun"
)(function* (scheduledTime: number) {
  yield* onSnapshotWorkflow(scheduledRun(PROFILE_SNAPSHOT_RUNS, scheduledTime))
})
