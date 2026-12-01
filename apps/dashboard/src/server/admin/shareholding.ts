// The shareholding archive's admin page, /admin/shareholding: the archive
// status, the last archive run and Run now, the last parse run of each kind
// (parse-runs.ts) with its Parse now and parse coverage, the sector table,
// the recent runs of every kind and the archive totals (spec apinrdw/kumora#303, "The admin page",
// #402, "Admin", #458, #479, "Admin", and #673, "Admin").
import { Conflict, NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { parseNow } from "@/server/admin/parse-now"
import { timePart } from "@/server/admin/part-timing"
import { sectorTable } from "@/server/admin/sectors"
import { readPage } from "@/server/archive/page-read"
import type { Action } from "@/server/auth/policy"
import { nextSectorRun } from "@/server/sectors/schedule"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"
import { above5ParseRuns } from "@/server/shareholding/above-5-parse"
import { archiveStatus } from "@/server/shareholding/archive-status"
import { classificationParseRuns } from "@/server/shareholding/classification-parse"
import { investorTypeParseRuns } from "@/server/shareholding/investor-type-parse"
import {
  archiveRun,
  lastRuns,
  recentRuns,
  startRun,
} from "@/server/shareholding/runs"
import { archiveTotals } from "@/server/shareholding/totals"
import {
  type LoggedRunKey,
  loggedRuns,
  type OpenedRun,
} from "@/server/shareholding/logged-runs"
import { runIdAt } from "@/server/shareholding/run-result"
import { nextParseRun, nextScheduledRun } from "@/server/shareholding/schedule"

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
    const reads = readPage(
      {
        lastRun: lastRuns,
        recentRuns: recentRuns(now),
        recentClassificationParseRuns: classificationParseRuns.recent(now),
        recentInvestorTypeParseRuns: investorTypeParseRuns.recent(now),
        recentAbove1ParseRuns: above1ParseRuns.recent(now),
        recentAbove5ParseRuns: above5ParseRuns.recent(now),
        totals: archiveTotals,
        lastClassificationParseRun: classificationParseRuns.lastRuns,
        lastInvestorTypeParseRun: investorTypeParseRuns.lastRuns,
        lastAbove1ParseRun: above1ParseRuns.lastRuns,
        lastAbove5ParseRun: above5ParseRuns.lastRuns,
        classificationParseCoverage: classificationParseRuns.parseCoverage,
        investorTypeParseCoverage: investorTypeParseRuns.parseCoverage,
        above1ParseCoverage: above1ParseRuns.parseCoverage,
        above5ParseCoverage: above5ParseRuns.parseCoverage,
      },
      timed
    ).pipe(timed("reads"), importingAsConflict)
    const { read, sectors } = yield* Effect.all(
      { read: reads, sectors: sectorTable.pipe(timed("sectors")) },
      { concurrency: "unbounded" }
    )
    return {
      status: yield* archiveStatus({
        archiveRuns: read.lastRun,
        kinds: {
          "above-5": {
            runs: read.lastAbove5ParseRun,
            cells: read.above5ParseCoverage.flatMap(({ days }) => days),
          },
          "above-1": {
            runs: read.lastAbove1ParseRun,
            cells: read.above1ParseCoverage.flatMap(({ months }) => months),
          },
          "investor-type": {
            runs: read.lastInvestorTypeParseRun,
            cells: read.investorTypeParseCoverage.flatMap(
              ({ months }) => months
            ),
          },
          "investor-classification": {
            runs: read.lastClassificationParseRun,
            cells: read.classificationParseCoverage.flatMap(
              ({ months }) => months
            ),
          },
        },
        lastSectorRun: sectors.lastRun,
        reports: read.totals.reports,
      }),
      sectors,
      lastRun: read.lastRun.last,
      nextRun: (yield* nextScheduledRun(DateTime.toDateUtc(now))).toISOString(),
      lastClassificationParseRun: read.lastClassificationParseRun.last,
      lastInvestorTypeParseRun: read.lastInvestorTypeParseRun.last,
      lastAbove1ParseRun: read.lastAbove1ParseRun.last,
      lastAbove5ParseRun: read.lastAbove5ParseRun.last,
      classificationParseCoverage: read.classificationParseCoverage,
      investorTypeParseCoverage: read.investorTypeParseCoverage,
      above1ParseCoverage: read.above1ParseCoverage,
      above5ParseCoverage: read.above5ParseCoverage,
      nextParseRun: (yield* nextParseRun(
        DateTime.toDateUtc(now)
      )).toISOString(),
      nextSectorRun: (yield* nextSectorRun(
        DateTime.toDateUtc(now)
      )).toISOString(),
      now: DateTime.formatIso(now),
      recentRuns: yield* loggedRuns({
        archive: read.recentRuns,
        "parse-investor-classification": read.recentClassificationParseRuns,
        "parse-investor-type": read.recentInvestorTypeParseRuns,
        "parse-above-1": read.recentAbove1ParseRuns,
        "parse-above-5": read.recentAbove5ParseRuns,
      }),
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
  const { run } = yield* readPage(
    { run: PARSE_RUNS[kind].byId(id) },
    timedRun
  ).pipe(importingAsConflict)
  return run === undefined
    ? yield* GONE
    : ({ kind, run, now } satisfies OpenedRun)
})

export const runArchiveNow = Effect.fn("runArchiveNow")(function* (
  headers: Headers
) {
  yield* authorize(headers, "admin.run-shareholding-archive")
  const id = yield* runIdAt(
    "admin",
    DateTime.toEpochMillis(yield* DateTime.now)
  )
  // The same words as ksei.ts's Run now refusal and the badge in
  // components/admin/archive/last-run-card.tsx.
  const refused = () =>
    Effect.fail(new Conflict({ message: "A run is in progress." }))
  // DuplicateRunId: another Run now in the same millisecond took the id.
  yield* startRun(id, "admin").pipe(
    Effect.catchTags({ RunInProgress: refused, DuplicateRunId: refused }),
    importingAsConflict
  )
  return { id }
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
