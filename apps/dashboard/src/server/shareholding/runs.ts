// The shareholding archive's runs on the shared run machinery
// (src/server/archive/): its runs in ArchiveDb, starts, last run and recent
// runs. Spec apinrdw/kumora#303, "Starting a run".
import { type DateTime, Effect } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import { type ArchiveSource, type RunId, RUNS_PREFIX } from "../archive/run.ts"
import {
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import {
  ArchiveRunResult,
  ArchiveTrigger,
  runIdAt,
  runningResult,
  RunSummary,
} from "./run-result.ts"

const SHAREHOLDING_RUNS = {
  runName: "Archive run",
  archive: "shareholding",
  runKind: "archive",
  runsPrefix: RUNS_PREFIX,
  triggers: ArchiveTrigger.literals,
  runIdAt,
  result: ArchiveRunResult,
  summary: RunSummary,
  summaryCounts: { notStoredCount: "notStored" },
  readersPastRetention: {},
  running: runningResult,
} satisfies ArchiveSource<ArchiveTrigger, RunSummary, ArchiveRunResult>

export const writeArchiveRun = (result: ArchiveRunResult) =>
  writeRunRow(SHAREHOLDING_RUNS, result)

// The last run and the last finished one, for the admin page.
export const lastRuns = lastRunsRead(SHAREHOLDING_RUNS)

// The runs started in the 30 days to `now`, newest first.
export const recentRuns = (now: DateTime.Utc) =>
  recentRunsRead(SHAREHOLDING_RUNS, now)

// The run with `id`, for the day log to open: undefined without one.
export const archiveRun = (id: RunId) => runRead(SHAREHOLDING_RUNS, id)

export const startRun = (id: RunId, trigger: ArchiveTrigger) =>
  startRunOf(SHAREHOLDING_RUNS, id, trigger)

// What each cron firing runs (`runArchiveCron`, cron.ts): one run per firing,
// named after its scheduled hour (UTC), unless a run is still in progress.
export const scheduledArchiveRun = Effect.fn("scheduledArchiveRun")(function* (
  scheduledTime: number
) {
  yield* scheduledRun(SHAREHOLDING_RUNS, scheduledTime)
})
