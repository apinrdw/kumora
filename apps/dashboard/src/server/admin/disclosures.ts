// The disclosure archive's admin page, /admin/disclosures: the Disclosure
// status and what needs an admin, Run now, the recent days and runs, the
// coverage by disclosure day, the unavailable attachments (specs
// apinrdw/kumora#715 and #854), the disclosure categories' counts and parsing switches (#1099), the register-report parse runs (#849), whose
// Parse now and coverage are register-reports.ts's, and the attachment
// migration runs (#1088), whose Migrate now is attachment-migration.ts's.
import { Conflict } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { timePart } from "@/server/admin/part-timing"
import { RUN_IN_PROGRESS, startNow } from "@/server/admin/start-now"
import { readPage } from "@/server/archive/page-read"
import {
  lastAttachmentMigrationRuns,
  recentAttachmentMigrationRuns,
} from "@/server/attachment-migration/runs"
import { disclosureCoverage } from "@/server/disclosures/coverage"
import {
  disclosureCategoriesRead,
  unavailableAttachmentsRead,
} from "@/server/disclosures/disclosure-index"
import {
  type Parsing,
  parsingRead,
  setParsing,
} from "@/server/disclosures/parsed-categories"
import { recentDisclosureDays } from "@/server/disclosures/recent-days"
import { disclosureStatus } from "@/server/disclosures/disclosure-status"
import { disclosureRunIdAt } from "@/server/disclosures/run-result"
import {
  lastDisclosureRuns,
  recentDisclosureRuns,
  startDisclosureRun,
} from "@/server/disclosures/runs"
import { stuckDays, stuckPaths } from "@/server/disclosures/stuck"
import {
  lastRegisterReportRuns,
  recentRegisterReportRuns,
} from "@/server/register-reports/runs"
import { nextParseRun } from "@/server/shareholding/schedule"
import { runsSchedule } from "@/server/stage"

export const DISCLOSURES_PATH =
  "/admin/disclosures" satisfies keyof FileRoutesByFullPath

const timed = (part: string) => timePart("disclosures", part)

export const disclosureArchivePage = Effect.fn("disclosureArchivePage")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      DISCLOSURES_PATH
    ).pipe(timed("authorize"))
    const now = yield* DateTime.now
    const scheduled = yield* runsSchedule
    const stuck = yield* stuckDays(now)
    const read = yield* readPage(
      {
        lastRuns: lastDisclosureRuns,
        recentRuns: yield* recentDisclosureRuns(now),
        recentDays: yield* recentDisclosureDays(now),
        coverage: disclosureCoverage(now, stuck),
        stuck,
        stuckPaths: stuckPaths(now),
        unavailable: unavailableAttachmentsRead(now),
        categories: disclosureCategoriesRead,
        parsing: parsingRead,
        lastRegisterReportRuns,
        recentRegisterReportRuns: recentRegisterReportRuns(now),
        lastAttachmentMigrationRuns,
        recentAttachmentMigrationRuns: recentAttachmentMigrationRuns(now),
      },
      timed
    ).pipe(timed("reads"), importingAsConflict)
    const { earliestDay, recentWaiting, backfillLeft } = read.coverage
    const registerReportsParsing = read.parsing.some(
      ({ category, parsing }) => category === "register-report" && parsing
    )
    return {
      status: yield* disclosureStatus({
        runs: read.lastRuns,
        recentRuns: read.recentRuns,
        earliestDay,
        recentWaiting,
        backfillLeft,
        olderRules: read.categories.olderRules,
        stuck: read.stuck,
        stuckPaths: read.stuckPaths,
        unavailable: read.unavailable,
        registerReportRuns: read.lastRegisterReportRuns,
        registerReportsParsing,
        now,
        runsSchedule: scheduled,
      }),
      coverage: read.coverage,
      categories: read.categories,
      // Each parsed category, and whether parsing is on for it.
      parsing: read.parsing,
      now: DateTime.formatIso(now),
      recentDays: read.recentDays,
      recentRuns: read.recentRuns,
      unavailable: read.unavailable,
      registerReportRun: {
        lastRun: read.lastRegisterReportRuns.last,
        // An ISO instant, null where no schedule runs or parsing is off.
        nextRun:
          scheduled && registerReportsParsing
            ? (yield* nextParseRun(DateTime.toDateUtc(now))).toISOString()
            : null,
        parsing: registerReportsParsing,
      },
      // Of the past 30 days.
      recentRegisterReportRuns: read.recentRegisterReportRuns,
      attachmentMigrationRun: {
        lastRun: read.lastAttachmentMigrationRuns.last,
      },
      // Of the past 30 days.
      recentAttachmentMigrationRuns: read.recentAttachmentMigrationRuns,
    }
  }
)

// Why a retry of an attachment (disclosure-retry.ts) is refused while a run is
// in progress. The same words as Run now's refusal (start-now.ts) and
// RUN_IN_PROGRESS in
// components/admin/archive/run-archive-button.tsx: the badge, and the
// disabled Try again's title.
export const runInProgress = Effect.fail(
  new Conflict({ message: RUN_IN_PROGRESS })
)

// Turns parsing on or off for a parsed category.
export const setCategoryParsing = Effect.fn("setCategoryParsing")(function* (
  headers: Headers,
  parsing: Parsing
) {
  yield* authorizeArchive(
    headers,
    "admin.set-category-parsing",
    DISCLOSURES_PATH
  )
  yield* setParsing(parsing)
})

// Starts a run now, refused while one is in progress.
export const runDisclosuresNow = Effect.fn("runDisclosuresNow")(function* (
  headers: Headers
) {
  yield* authorizeArchive(
    headers,
    "admin.run-disclosure-archive",
    DISCLOSURES_PATH
  )
  return yield* startNow(
    { runIdAt: disclosureRunIdAt, start: startDisclosureRun },
    "admin"
  )
})
