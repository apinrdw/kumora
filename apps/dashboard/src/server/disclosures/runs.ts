// The disclosure archive's runs on the shared run machinery
// (src/server/archive/): its runs in ArchiveDb, starts, and the last run and
// recent runs its admin page reads in one ArchiveDb batch. Its bucket never
// held run records, so the cutover import finds none and only marks the
// kind imported.
import { wibDateAt, wibDayStart } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import { RETENTION_DAYS } from "../archive/retention.ts"
import { type ArchiveSource, type RunId, RUNS_PREFIX } from "../archive/run.ts"
import {
  lastRunRead,
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { recentFromOn } from "./disclosure-day.ts"
import {
  DisclosureRunResult,
  DisclosureRunSummary,
  DisclosureTrigger,
  disclosureRunIdAt,
  runningDisclosureResult,
} from "./run-result.ts"

export const DISCLOSURE_RUNS = {
  runName: "Disclosure run",
  archive: "disclosure",
  runKind: "archive",
  runsPrefix: RUNS_PREFIX,
  triggers: DisclosureTrigger.literals,
  runIdAt: disclosureRunIdAt,
  result: DisclosureRunResult,
  summary: DisclosureRunSummary,
  summaryCounts: { notStoredCount: "notStored", unlistedCount: "unlistedDays" },
  readersPastRetention: {},
  running: runningDisclosureResult,
} satisfies ArchiveSource<
  DisclosureTrigger,
  DisclosureRunSummary,
  DisclosureRunResult
>

export const writeDisclosureRun = (result: DisclosureRunResult) =>
  writeRunRow(DISCLOSURE_RUNS, result)

// The last run, which holds off another: undefined before any run.
export const lastDisclosureRun = lastRunRead(DISCLOSURE_RUNS)

// The last run and the last finished one, for the admin page.
export const lastDisclosureRuns = lastRunsRead(DISCLOSURE_RUNS)

// The runs started on a recent day in WIB, newest first: about 670, with a
// firing every 15 minutes.
export const recentDisclosureRuns = Effect.fnUntraced(function* (
  now: DateTime.Utc
) {
  const from = yield* recentFromOn(yield* wibDateAt(now))
  return recentRunsRead(
    DISCLOSURE_RUNS,
    now,
    DateTime.toEpochMillis(yield* wibDayStart(from))
  )
})

// The start of the first of the RETENTION_DAYS WIB days to today, whose runs
// the page reads.
export const keptFrom = Effect.fnUntraced(function* (now: DateTime.Utc) {
  // Every WIB day is 24 hours.
  return DateTime.subtract(yield* wibDayStart(yield* wibDateAt(now)), {
    days: RETENTION_DAYS - 1,
  })
})

// The runs of the RETENTION_DAYS WIB days to today that aren't on a recent
// day, newest first, and those of the oldest recent day, so a page holds them
// past the midnight that day leaves the recent ones: about 2,300.
export const olderDisclosureRuns = Effect.fnUntraced(function* (
  now: DateTime.Utc
) {
  const today = yield* wibDateAt(now)
  const recentFrom = yield* wibDayStart(yield* recentFromOn(today))
  return recentRunsRead(
    DISCLOSURE_RUNS,
    now,
    DateTime.toEpochMillis(yield* keptFrom(now)),
    DateTime.toEpochMillis(DateTime.add(recentFrom, { days: 1 }))
  )
})

// The run with `id`, for the run log to open: undefined without one.
export const disclosureRunById = (id: RunId) => runRead(DISCLOSURE_RUNS, id)

export const startDisclosureRun = (id: RunId, trigger: DisclosureTrigger) =>
  startRunOf(DISCLOSURE_RUNS, id, trigger)

// What each cron firing runs (`runDisclosureCron`, cron.ts): a run named
// after its firing, unless a run is still in progress.
export const scheduledDisclosureRun = Effect.fn("scheduledDisclosureRun")(
  function* (scheduledTime: number) {
    yield* scheduledRun(DISCLOSURE_RUNS, scheduledTime)
  }
)
