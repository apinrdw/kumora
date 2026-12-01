// The profile snapshot runs on the shared run machinery (src/server/archive/):
// rows in ArchiveDb and starts. They are a run kind of the shareholding
// archive, IDX's, whose bucket the cutover import lists: it never held a
// profile snapshot run's record, so the import only marks the kind imported.
import { Effect } from "effect"

import { type ArchiveSource, dailyRunIdAt } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { scheduledRun } from "../archive/runs.ts"
import {
  ProfileSnapshotResult,
  ProfileSnapshotSummary,
  ProfileSnapshotTrigger,
  runningProfileSnapshot,
} from "./run-result.ts"

const PROFILE_SNAPSHOT_RUNS = {
  runName: "Profile snapshot run",
  archive: "shareholding",
  runKind: "profile-snapshot",
  runsPrefix: "profile-snapshot-runs/",
  triggers: ProfileSnapshotTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: ProfileSnapshotResult,
  summary: ProfileSnapshotSummary,
  readersPastRetention: {},
  running: runningProfileSnapshot,
} satisfies ArchiveSource<
  ProfileSnapshotTrigger,
  ProfileSnapshotSummary,
  ProfileSnapshotResult
>

export const writeProfileSnapshotRun = (result: ProfileSnapshotResult) =>
  writeRunRow(PROFILE_SNAPSHOT_RUNS, result)

// What the cron's firing runs (`runProfileSnapshotCron`, cron.ts): a run
// named after its day, unless a run is still in progress.
export const scheduledProfileSnapshotRun = Effect.fn(
  "scheduledProfileSnapshotRun"
)(function* (scheduledTime: number) {
  yield* scheduledRun(PROFILE_SNAPSHOT_RUNS, scheduledTime)
})
