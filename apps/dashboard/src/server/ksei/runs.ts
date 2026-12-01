// The KSEI archive's runs on the shared run machinery (src/server/archive/):
// its runs in ArchiveDb, starts, and the last runs, recent runs and latest
// Deep backfill its admin page reads in one ArchiveDb batch. Spec
// apinrdw/kumora#327, "Starting a run".
import { type DateTime, Effect, Predicate, Schema } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import type { Rows } from "../archive/page-read.ts"
import {
  type ArchiveSource,
  dailyRunIdAt,
  type RunId,
  RUNS_PREFIX,
} from "../archive/run.ts"
import {
  judged,
  lastRunsRead,
  latestRunWhereRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { importedKind } from "../archive/run-import.ts"
import {
  decodeRuns,
  IS_DONE,
  isDone,
  kindParams,
  OF_KIND,
  writeRunRow,
} from "../archive/run-rows.ts"
import { KseiReportKind } from "./kind.ts"
import {
  KseiRunResult,
  KseiRunSummary,
  KseiTrigger,
  runningKseiResult,
} from "./run-result.ts"

const readBothLists = Predicate.and(
  isDone,
  ({ listingFailures }: KseiRunResult) => listingFailures.length === 0
)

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
  // The newest runs to have read both kinds' lists, which kseiListsRead reads,
  // and the latest Deep backfill that has ended with its finds, for
  // lastKseiDeepBackfills.
  readersPastRetention: {
    cron: readBothLists,
    admin: readBothLists,
    deep: (run) => run.deep !== null,
  },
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

const deepBackfillWithFinds = latestRunWhereRead(KSEI_RUNS, "deep")

// The latest Deep backfill that has ended with its finds, however old: the
// months it found nothing for are the coverage's "not found". And the latest
// that has ended, which can have failed before its finds or died unrecorded:
// a run in progress is the newest, so one of the newest two, which the first
// page of PAGE_ROWS (../archive/runs.ts) holds. Undefined before any.
export const lastKseiDeepBackfills = {
  ...deepBackfillWithFinds,
  read: Effect.fnUntraced(function* (rows: ReadonlyArray<Rows>) {
    const withFinds = yield* deepBackfillWithFinds.read(rows)
    const newest = yield* Effect.forEach(
      yield* decodeRuns(KseiRunResult, rows[0] ?? []),
      judged
    )
    const ended = newest.find(({ result }) => result.outcome !== "running")
    return { withFinds, ended: ended?.result ?? withFinds }
  }),
}

const ListsRead = Schema.Record(KseiReportKind, Schema.NullOr(Schema.Number))
export type KseiListsRead = typeof ListsRead.Type

// When the newest run that read each kind's list started, epoch ms, however
// old: null before any. A Deep backfill reads the lists too. A run that
// failed, or whose record says running, read none, and a partial one read
// those its listingFailures don't name. Runs are never deleted. One row, and
// no record read.
// Decision: a KSEI report is late only once its kind's list was read past its deadline
// (apps/dashboard/docs/adr/0156-a-ksei-report-is-late-only-once-its-kinds-list-was-read-past-its-deadline.md)
export const kseiListsRead = {
  kinds: [importedKind(KSEI_RUNS)],
  statements: [
    {
      sql: `SELECT ${KseiReportKind.literals
        .map(
          (kind) =>
            `(SELECT started_at FROM run WHERE ${OF_KIND} AND ${IS_DONE} ` +
            "AND NOT EXISTS (" +
            "SELECT 1 FROM json_each(run.record, '$.listingFailures') " +
            `WHERE value ->> '$.kind' = '${kind}') ` +
            `ORDER BY started_at DESC LIMIT 1) AS "${kind}"`
        )
        .join(", ")}`,
      params: kindParams(KSEI_RUNS),
    },
  ],
  read: ([rows = []]: ReadonlyArray<Rows>) =>
    Schema.decodeUnknownEffect(ListsRead)(rows[0]),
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
