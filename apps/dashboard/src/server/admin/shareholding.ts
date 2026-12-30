// The shareholding archive's admin page, /admin/shareholding: the archive
// status, the last archive run and Run now, the last parse run of each kind
// (parse-runs.ts) with its Parse now and parse coverage, the last profile
// snapshot run (profile-snapshots.ts has its Run now), the sector table,
// the day log's runs of every kind and the archive totals (spec apinrdw/kumora#303, "The admin page",
// #402, "Admin", #458, #479, "Admin", and #673, "Admin").
import { wibDateAt } from "@workspace/relay"
import { NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { parseNow, startNow } from "@/server/admin/start-now"
import { timePart } from "@/server/admin/part-timing"
import { sectorTable } from "@/server/admin/sectors"
import { readPage } from "@/server/archive/page-read"
import { hourlyRunIdAt } from "@/server/archive/run"
import type { Action } from "@/server/auth/policy"
import {
  lastProfileSnapshotRuns,
  profileSnapshotRunById,
  recentProfileSnapshotRuns,
} from "@/server/profile-snapshots/runs"
import { nextProfileSnapshotRun } from "@/server/profile-snapshots/schedule"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"
import { above5ParseRuns } from "@/server/shareholding/above-5-parse"
import { archiveStatus } from "@/server/shareholding/archive-status"
import { classificationParseRuns } from "@/server/shareholding/classification-parse"
import {
  expectedByDay,
  expectedByMonth,
} from "@/server/shareholding/expected-reports"
import { investorTypeParseRuns } from "@/server/shareholding/investor-type-parse"
import {
  archiveRun,
  lastRuns,
  listReadAt,
  recentRuns,
  startRun,
} from "@/server/shareholding/runs"
import { archiveTotals } from "@/server/shareholding/totals"
import type { ParsedReportKey } from "@/server/shareholding/kind"
import {
  type LoggedRunKey,
  loggedRuns,
  type OpenedRun,
} from "@/server/shareholding/logged-runs"
import { scheduledLeftToday } from "@/server/shareholding/schedule"
import { runsSchedule } from "@/server/stage"

const SHAREHOLDING_PATH =
  "/admin/shareholding" satisfies keyof FileRoutesByFullPath

const authorize = (
  headers: Headers,
  action: Extract<
    Action,
    `admin.${string}-shareholding-archive` | "admin.run-shareholding-parse"
  >
) => authorizeArchive(headers, action, SHAREHOLDING_PATH)

const timed = (part: string) => timePart("shareholding", part)

export const shareholdingArchivePage = Effect.fn("shareholdingArchivePage")(
  function* (headers: Headers) {
    yield* authorize(headers, "admin.view-shareholding-archive").pipe(
      timed("authorize")
    )
    const now = yield* DateTime.now
    const scheduled = yield* runsSchedule
    const reads = readPage(
      {
        lastRun: lastRuns,
        listReadAt,
        recentRuns: recentRuns(now),
        recentClassificationParseRuns: classificationParseRuns.recent(now),
        recentInvestorTypeParseRuns: investorTypeParseRuns.recent(now),
        recentAbove1ParseRuns: above1ParseRuns.recent(now),
        recentAbove5ParseRuns: above5ParseRuns.recent(now),
        recentProfileSnapshotRuns: recentProfileSnapshotRuns(now),
        totals: archiveTotals,
        lastClassificationParseRun: classificationParseRuns.lastRuns,
        lastInvestorTypeParseRun: investorTypeParseRuns.lastRuns,
        lastAbove1ParseRun: above1ParseRuns.lastRuns,
        lastAbove5ParseRun: above5ParseRuns.lastRuns,
        lastProfileSnapshotRun: lastProfileSnapshotRuns,
        classificationParseCoverage: classificationParseRuns.parseCoverageCells,
        investorTypeParseCoverage: investorTypeParseRuns.parseCoverageCells,
        above1ParseCoverage: above1ParseRuns.parseCoverageCells,
        above5ParseCoverage: above5ParseRuns.parseCoverageCells,
      },
      timed
    ).pipe(timed("reads"), importingAsConflict)
    const { read, sectors } = yield* Effect.all(
      { read: reads, sectors: sectorTable.pipe(timed("sectors")) },
      { concurrency: "unbounded" }
    )
    const judgment = scheduled
      ? { today: yield* wibDateAt(now), listReadAt: read.listReadAt }
      : null
    const above5 = yield* expectedByDay(read.above5ParseCoverage, judgment)
    const above1 = yield* expectedByMonth(read.above1ParseCoverage, judgment)
    const investorType = yield* expectedByMonth(
      read.investorTypeParseCoverage,
      judgment
    )
    const classification = yield* expectedByMonth(
      read.classificationParseCoverage,
      judgment
    )
    return {
      status: yield* archiveStatus({
        archiveRuns: read.lastRun,
        kinds: {
          "above-5": {
            runs: read.lastAbove5ParseRun,
            cells: above5.parseCoverage.flatMap(({ days }) => days),
          },
          "above-1": {
            runs: read.lastAbove1ParseRun,
            cells: above1.parseCoverage.flatMap(({ months }) => months),
          },
          "investor-type": {
            runs: read.lastInvestorTypeParseRun,
            cells: investorType.parseCoverage.flatMap(({ months }) => months),
          },
          "investor-classification": {
            runs: read.lastClassificationParseRun,
            cells: classification.parseCoverage.flatMap(({ months }) => months),
          },
        },
        profileSnapshots: read.lastProfileSnapshotRun,
        lastSectorRun: sectors.lastRun,
        reports: read.totals.reports,
        now,
        runsSchedule: scheduled,
      }),
      sectors,
      lastRun: read.lastRun.last,
      lastClassificationParseRun: read.lastClassificationParseRun.last,
      lastInvestorTypeParseRun: read.lastInvestorTypeParseRun.last,
      lastAbove1ParseRun: read.lastAbove1ParseRun.last,
      lastAbove5ParseRun: read.lastAbove5ParseRun.last,
      lastProfileSnapshotRun: read.lastProfileSnapshotRun.last,
      // An ISO instant, null where no schedule runs.
      nextProfileSnapshotRun: scheduled
        ? (yield* nextProfileSnapshotRun(DateTime.toDateUtc(now))).toISOString()
        : null,
      classificationParseCoverage: classification.parseCoverage,
      investorTypeParseCoverage: investorType.parseCoverage,
      above1ParseCoverage: above1.parseCoverage,
      above5ParseCoverage: above5.parseCoverage,
      // When each kind's next report is due, an ISO instant: null where no
      // schedule runs, before any report, and past the trading calendar.
      nextDeadlines: {
        "above-5": above5.nextDeadline,
        "above-1": above1.nextDeadline,
        "investor-type": investorType.nextDeadline,
        "investor-classification": classification.nextDeadline,
      },
      now: DateTime.formatIso(now),
      loggedRuns: yield* loggedRuns({
        archive: read.recentRuns,
        "parse-investor-classification": read.recentClassificationParseRuns,
        "parse-investor-type": read.recentInvestorTypeParseRuns,
        "parse-above-1": read.recentAbove1ParseRuns,
        "parse-above-5": read.recentAbove5ParseRuns,
        "profile-snapshot": read.recentProfileSnapshotRuns,
      }),
      // Today's runs still to come, none where no schedule runs.
      scheduledRuns: scheduled
        ? yield* scheduledLeftToday(DateTime.toDateUtc(now))
        : [],
      totals: read.totals,
    }
  }
)

const PARSE_RUNS = {
  "parse-investor-classification": classificationParseRuns,
  "parse-investor-type": investorTypeParseRuns,
  "parse-above-1": above1ParseRuns,
  "parse-above-5": above5ParseRuns,
}

const timedRun = (part: string) => timePart("shareholding run", part)

const GONE = new NotFound({ message: "This run is no longer recorded." })

// A run the day log opens: its whole record, read when it opens, as the log
// itself reads only summaries.
export const shareholdingRun = Effect.fn("shareholdingRun")(function* (
  headers: Headers,
  { kind, id }: LoggedRunKey
) {
  yield* authorize(headers, "admin.view-shareholding-archive").pipe(
    timedRun("authorize")
  )
  const now = DateTime.formatIso(yield* DateTime.now)
  if (kind === "archive") {
    const { run } = yield* readPage({ run: archiveRun(id) }, timedRun).pipe(
      importingAsConflict
    )
    return run === undefined
      ? yield* GONE
      : ({ kind, run, now } satisfies OpenedRun)
  }
  if (kind === "profile-snapshot") {
    const { run } = yield* readPage(
      { run: profileSnapshotRunById(id) },
      timedRun
    ).pipe(importingAsConflict)
    return run === undefined
      ? yield* GONE
      : ({ kind, run, now } satisfies OpenedRun)
  }
  const { run } = yield* readPage(
    { run: PARSE_RUNS[kind].byId(id) },
    timedRun
  ).pipe(importingAsConflict)
  return run === undefined
    ? yield* GONE
    : ({ kind, run, now } satisfies OpenedRun)
})

// How many stocks the parsed holdings of a report hold, counted when an
// admin opens its cell: the page's own read leaves the holder tables alone.
export const shareholdingStocksParsed = Effect.fn("shareholdingStocksParsed")(
  function* (headers: Headers, { kind, date }: ParsedReportKey) {
    yield* authorize(headers, "admin.view-shareholding-archive")
    return yield* PARSE_RUNS[`parse-${kind}`].stocksParsed(date)
  }
)

export const runArchiveNow = Effect.fn("runArchiveNow")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-shareholding-archive")
  return yield* startNow({ runIdAt: hourlyRunIdAt, start: startRun }, "admin")
})

export const parseClassificationNow = Effect.fn("parseClassificationNow")(
  function* (headers: Headers) {
    yield* authorize(headers, "admin.run-shareholding-parse")
    return yield* parseNow(classificationParseRuns)
  }
)

export const parseInvestorTypeNow = Effect.fn("parseInvestorTypeNow")(
  function* (headers: Headers) {
    yield* authorize(headers, "admin.run-shareholding-parse")
    return yield* parseNow(investorTypeParseRuns)
  }
)

export const parseAbove1Now = Effect.fn("parseAbove1Now")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-shareholding-parse")
  return yield* parseNow(above1ParseRuns)
})

export const parseAbove5Now = Effect.fn("parseAbove5Now")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-shareholding-parse")
  return yield* parseNow(above5ParseRuns)
})
