// The shareholding archive's runs on the shared run machinery
// (src/server/archive/): its runs in ArchiveDb, starts, last run and recent
// runs. Spec apinrdw/kumora#303, "Starting a run".
import { type DateTime, Effect, Schema } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import type { Rows } from "../archive/page-read.ts"
import {
  type ArchiveSource,
  hourlyRunIdAt,
  type RunId,
  RUNS_PREFIX,
} from "../archive/run.ts"
import { importedKind } from "../archive/run-import.ts"
import {
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { isDone, lastDoneStatement, writeRunRow } from "../archive/run-rows.ts"
import {
  ArchiveRunResult,
  ArchiveTrigger,
  runningResult,
  RunSummary,
} from "./run-result.ts"

const SHAREHOLDING_RUNS = {
  runName: "Archive run",
  archive: "shareholding",
  runKind: "archive",
  runsPrefix: RUNS_PREFIX,
  triggers: ArchiveTrigger.literals,
  runIdAt: hourlyRunIdAt,
  result: ArchiveRunResult,
  summary: RunSummary,
  summaryCounts: { notStoredCount: "notStored" },
  // The newest run that read IDX's list, which listReadAt reads.
  readersPastRetention: { cron: isDone, admin: isDone },
  running: runningResult,
} satisfies ArchiveSource<ArchiveTrigger, RunSummary, ArchiveRunResult>

export const writeArchiveRun = (result: ArchiveRunResult) =>
  writeRunRow(SHAREHOLDING_RUNS, result)

// The last run and the last finished one, for the admin page.
export const lastRuns = lastRunsRead(SHAREHOLDING_RUNS)

// The runs started in the 30 days to `now`, newest first.
export const recentRuns = (now: DateTime.Utc) =>
  recentRunsRead(SHAREHOLDING_RUNS, now)

const DoneRun = Schema.Struct({ started_at: Schema.Number })

// When the newest run that read IDX's list started, epoch ms: undefined before
// any. A run that failed read none.
// Decision: a report is late only once IDX's list was read past its deadline
// (apps/dashboard/docs/adr/0151-a-report-is-late-only-once-idxs-list-was-read-past-its-deadline.md)
export const listReadAt = {
  kinds: [importedKind(SHAREHOLDING_RUNS)],
  statements: [lastDoneStatement(SHAREHOLDING_RUNS)],
  read: ([rows = []]: ReadonlyArray<Rows>) =>
    Effect.map(
      Schema.decodeUnknownEffect(Schema.Array(DoneRun))(rows),
      (done) => done.at(0)?.started_at
    ),
}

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
