// The KSEI archive's admin page, /admin/ksei: the KSEI archive status, the
// last KSEI archive run, Run now and Deep backfill, the last KSEI parse run
// and Parse now, the day log's runs and those still to come today, the KSEI
// coverage with the parse coverage in it, the last Deep backfill and the totals
// (spec apinrdw/kumora#836).
import { Conflict, NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { readPage } from "@/server/archive/page-read"
import { dailyRunIdAt } from "@/server/archive/run"
import type { Action } from "@/server/auth/policy"
import { kseiArchiveStatus } from "@/server/ksei/archive-status"
import { kseiCoverage } from "@/server/ksei/coverage"
import { parseNow } from "@/server/admin/parse-now"
import { timePart } from "@/server/admin/part-timing"
import {
  type KseiLoggedRunKey,
  kseiLoggedRuns,
  type OpenedKseiRun,
} from "@/server/ksei/logged-runs"
import { kseiParseRuns } from "@/server/ksei/parse-runs"
import { kseiReportIndex } from "@/server/ksei/report-index"
import type { KseiTrigger } from "@/server/ksei/run-result"
import {
  kseiListsRead,
  kseiRunById,
  lastKseiDeepBackfills,
  lastKseiRuns,
  recentKseiRuns,
  startKseiRun,
} from "@/server/ksei/runs"
import { scheduledKseiLeftToday } from "@/server/ksei/schedule"
import { runsSchedule } from "@/server/stage"

const KSEI_PATH = "/admin/ksei" satisfies keyof FileRoutesByFullPath

const authorize = (
  headers: Headers,
  action:
    | Extract<Action, `admin.${string}-ksei-archive`>
    | "admin.run-ksei-parse"
) => authorizeArchive(headers, action, KSEI_PATH)

const timed = (part: string) => timePart("ksei", part)

export const kseiArchivePage = Effect.fn("kseiArchivePage")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.view-ksei-archive").pipe(timed("authorize"))
  const now = yield* DateTime.now
  const scheduled = yield* runsSchedule
  const read = yield* readPage(
    {
      lastRun: lastKseiRuns,
      recentRuns: recentKseiRuns(now),
      recentParseRuns: kseiParseRuns.recent(now),
      listsRead: kseiListsRead,
      reportIndex: kseiReportIndex,
      lastDeepBackfill: lastKseiDeepBackfills,
      lastParseRun: kseiParseRuns.lastRuns,
      parseCoverage: kseiParseRuns.parseCoverageCells,
    },
    timed
  ).pipe(timed("reads"), importingAsConflict)
  const { withFinds, ended } = read.lastDeepBackfill
  const coverage = yield* kseiCoverage(
    read.reportIndex.versions,
    read.parseCoverage,
    withFinds,
    scheduled ? read.listsRead : null,
    now
  ).pipe(timed("coverage"))
  return {
    status: yield* kseiArchiveStatus({
      archiveRuns: read.lastRun,
      parseRuns: read.lastParseRun,
      coverage,
      reports: read.reportIndex.totals.reports,
      now,
      runsSchedule: scheduled,
    }),
    lastRun: read.lastRun.last,
    lastParseRun: read.lastParseRun.last,
    now: DateTime.formatIso(now),
    recentRuns: yield* kseiLoggedRuns(read.recentRuns, read.recentParseRuns),
    // Today's runs still to come, none where no schedule runs.
    scheduledRuns: scheduled
      ? yield* scheduledKseiLeftToday(DateTime.toDateUtc(now))
      : [],
    totals: read.reportIndex.totals,
    // The Deep backfill the coverage's months not found come from.
    lastDeepBackfill: withFinds && {
      id: withFinds.id,
      finishedAt: withFinds.finishedAt,
    },
    // The last Deep backfill to end, which can have failed before its finds,
    // with no finishedAt when it died unrecorded.
    lastDeepEnd: ended && {
      startedAt: ended.startedAt,
      finishedAt: ended.finishedAt,
      outcome: ended.outcome,
    },
    coverage,
  }
})

const timedRun = (part: string) => timePart("ksei run", part)

const GONE = new NotFound({ message: "This run is no longer recorded." })

// A run the day log opens: its whole record, read when it opens, as the log
// itself reads only summaries.
export const kseiRun = Effect.fn("kseiRun")(function* (
  headers: Headers,
  { kind, id }: KseiLoggedRunKey
) {
  yield* authorize(headers, "admin.view-ksei-archive").pipe(
    timedRun("authorize")
  )
  const now = DateTime.formatIso(yield* DateTime.now)
  if (kind === "archive") {
    const { run } = yield* readPage({ run: kseiRunById(id) }, timedRun).pipe(
      importingAsConflict
    )
    return run === undefined
      ? yield* GONE
      : ({ kind, run, now } satisfies OpenedKseiRun)
  }
  const { run } = yield* readPage(
    { run: kseiParseRuns.byId(id) },
    timedRun
  ).pipe(importingAsConflict)
  return run === undefined
    ? yield* GONE
    : ({ kind, run, now } satisfies OpenedKseiRun)
})

// Starts a `trigger` run now, refused while one is in progress or the
// archive's runs are still importing.
const startNow = Effect.fnUntraced(function* (
  trigger: Exclude<KseiTrigger, "cron">
) {
  const id = yield* dailyRunIdAt(
    trigger,
    DateTime.toEpochMillis(yield* DateTime.now)
  )
  // The same words as shareholding.ts's Run now refusal and the badge in
  // components/admin/archive/run-archive-button.tsx.
  const refused = () =>
    Effect.fail(new Conflict({ message: "A run is in progress." }))
  // DuplicateRunId: another start in the same millisecond took the id.
  yield* startKseiRun(id, trigger).pipe(
    Effect.catchTags({ RunInProgress: refused, DuplicateRunId: refused }),
    importingAsConflict
  )
  return { id }
})

export const runKseiNow = Effect.fn("runKseiNow")(function* (headers: Headers) {
  yield* authorize(headers, "admin.run-ksei-archive")
  return yield* startNow("admin")
})

export const deepBackfillKsei = Effect.fn("deepBackfillKsei")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.deep-backfill-ksei-archive")
  return yield* startNow("deep")
})

// Starts a KSEI parse run now, refused while one is queued or running.
export const parseKseiNow = Effect.fn("parseKseiNow")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-ksei-parse")
  return yield* parseNow(kseiParseRuns)
})
