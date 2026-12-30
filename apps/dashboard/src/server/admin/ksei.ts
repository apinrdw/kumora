// The KSEI archive's admin page, /admin/ksei: the KSEI archive status, the
// last KSEI archive run, Run now and Deep backfill, the last KSEI parse run
// and Parse now, the day log's runs and those still to come today, the KSEI
// coverage with the parse coverage in it, the last Deep backfill and the totals
// (spec apinrdw/kumora#836).
import { NotFound } from "@workspace/server"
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
import { parseNow, startNow } from "@/server/admin/start-now"
import { timePart } from "@/server/admin/part-timing"
import {
  type KseiLoggedRunKey,
  kseiLoggedRuns,
  type OpenedKseiRun,
} from "@/server/ksei/logged-runs"
import type { ParsedKseiReportKey } from "@/server/ksei/kind"
import { kseiParseRuns } from "@/server/ksei/parse-runs"
import { kseiReportIndex } from "@/server/ksei/report-index"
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

// How many stocks the parsed Securities holdings of a period end hold,
// counted when an admin opens its month.
export const kseiStocksParsed = Effect.fn("kseiStocksParsed")(function* (
  headers: Headers,
  { date }: ParsedKseiReportKey
) {
  yield* authorize(headers, "admin.view-ksei-archive")
  return yield* kseiParseRuns.stocksParsed(date)
})

const KSEI_RUNS = { runIdAt: dailyRunIdAt, start: startKseiRun }

export const runKseiNow = Effect.fn("runKseiNow")(function* (headers: Headers) {
  yield* authorize(headers, "admin.run-ksei-archive")
  return yield* startNow(KSEI_RUNS, "admin")
})

export const deepBackfillKsei = Effect.fn("deepBackfillKsei")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.deep-backfill-ksei-archive")
  return yield* startNow(KSEI_RUNS, "deep")
})

// Starts a KSEI parse run now, refused while one is queued or running.
export const parseKseiNow = Effect.fn("parseKseiNow")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-ksei-parse")
  return yield* parseNow(kseiParseRuns)
})
