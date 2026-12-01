// The KSEI archive's runs on the shared run machinery (src/server/archive/):
// its runs in ArchiveDb, starts, and the last runs, recent runs and latest
// deep run its admin page reads in one ArchiveDb batch. Spec
// apinrdw/kumora#327, "Starting a run".
import { type DateTime, Effect } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import type { Rows } from "../archive/page-read.ts"
import {
  type ArchiveSource,
  dailyRunIdAt,
  type RunId,
  RUNS_PREFIX,
} from "../archive/run.ts"
import {
  lastRunsRead,
  latestRunWhereRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { decodeRuns, writeRunRow } from "../archive/run-rows.ts"
import {
  KseiRunResult,
  KseiRunSummary,
  KseiTrigger,
  runningKseiResult,
} from "./run-result.ts"

const KSEI_RUNS = {
  runName: "KSEI archive run",
  archive: "ksei",
  runKind: "archive",
  runsPrefix: RUNS_PREFIX,
  triggers: KseiTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: KseiRunResult,
  summary: KseiRunSummary,
  summaryCounts: {
    md5MismatchCount: "md5Mismatches",
    listingFailureCount: "listingFailures",
    notStoredCount: "notStored",
    probeFailureCount: "deep.probeFailures",
  },
  // The latest deep run that has ended with its finds.
  readersPastRetention: { deep: (run) => run.deep !== null },
  running: runningKseiResult,
} satisfies ArchiveSource<KseiTrigger, KseiRunSummary, KseiRunResult>

export const writeKseiRun = (result: KseiRunResult) =>
  writeRunRow(KSEI_RUNS, result)

// The last run and the last finished one, for the admin page.
export const lastKseiRuns = lastRunsRead(KSEI_RUNS)

// The runs started in the 30 days to `now`, newest first.
export const recentKseiRuns = (now: DateTime.Utc) =>
  recentRunsRead(KSEI_RUNS, now)

// The run with `id`, for the day log to open: undefined without one.
export const kseiRunById = (id: RunId) => runRead(KSEI_RUNS, id)

const deepRunWithFinds = latestRunWhereRead(KSEI_RUNS, "deep")

// The latest deep run that has ended with its finds, however old: the months
// it found nothing for are the coverage's "not found". And the latest that
// has ended, which can have failed before its finds. Undefined before any.
export const lastKseiDeepRuns = {
  ...deepRunWithFinds,
  read: Effect.fnUntraced(function* (rows: ReadonlyArray<Rows>) {
    const withFinds = yield* deepRunWithFinds.read(rows)
    const newest = yield* decodeRuns(KseiRunResult, rows[0] ?? [])
    return {
      withFinds,
      ended: newest.find(({ finishedAt }) => finishedAt !== null) ?? withFinds,
    }
  }),
}

export const startKseiRun = (id: RunId, trigger: KseiTrigger) =>
  startRunOf(KSEI_RUNS, id, trigger)

// What each cron firing runs (`runKseiCron`, cron.ts): one run a day, named
// after its scheduled date (UTC), unless a run is still in progress.
export const scheduledKseiRun = Effect.fn("scheduledKseiRun")(function* (
  scheduledTime: number
) {
  yield* scheduledRun(KSEI_RUNS, scheduledTime)
})
