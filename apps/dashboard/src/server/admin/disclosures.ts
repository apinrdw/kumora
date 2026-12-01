// The disclosure archive's admin page, /admin/disclosures: the Disclosure
// status and what needs an admin, Run now, the recent days and runs, the
// coverage by disclosure day and the unavailable attachments (specs
// apinrdw/kumora#715 and #854).
import { Conflict } from "@workspace/server"
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import { disclosureCoverage } from "@/server/disclosures/coverage"
import { unavailableAttachmentsRead } from "@/server/disclosures/disclosure-index"
import { recentDisclosureDays } from "@/server/disclosures/recent-days"
import { disclosureStatus } from "@/server/disclosures/disclosure-status"
import { disclosureRunIdAt } from "@/server/disclosures/run-result"
import {
  lastDisclosureRuns,
  recentDisclosureRuns,
  startDisclosureRun,
} from "@/server/disclosures/runs"
import { stuckDays, stuckPaths } from "@/server/disclosures/stuck"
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
        unavailable: unavailableAttachmentsRead,
      },
      timed
    ).pipe(timed("reads"), importingAsConflict)
    const { earliestDay, recentFrom, backfillLeft, months } = read.coverage
    return {
      status: yield* disclosureStatus({
        runs: read.lastRuns,
        recentRuns: read.recentRuns,
        earliestDay,
        recentWaiting: months
          .flatMap(({ days }) => days)
          .reduce(
            (sum, day) =>
              day !== null && day.date >= recentFrom ? sum + day.waiting : sum,
            0
          ),
        backfillLeft,
        stuck: read.stuck,
        stuckPaths: read.stuckPaths,
        unavailable: read.unavailable.attachments,
        now,
        runsSchedule: scheduled,
      }),
      coverage: read.coverage,
      now: DateTime.formatIso(now),
      recentDays: read.recentDays,
      recentRuns: read.recentRuns,
      unavailable: read.unavailable,
    }
  }
)

// Why a run, or a retry of an attachment (disclosure-retry.ts), is refused
// while a run is in progress. The same words as the other archives' Run now
// refusal and the badge in components/admin/archive/last-run-card.tsx.
export const runInProgress = Effect.fail(
  new Conflict({ message: "A run is in progress." })
)

// Starts a run now, refused while one is in progress.
export const runDisclosuresNow = Effect.fn("runDisclosuresNow")(function* (
  headers: Headers
) {
  yield* authorizeArchive(
    headers,
    "admin.run-disclosure-archive",
    DISCLOSURES_PATH
  )
  const id = yield* disclosureRunIdAt(
    "admin",
    DateTime.toEpochMillis(yield* DateTime.now)
  )
  const refused = () => runInProgress
  // DuplicateRunId: another start in the same millisecond took the id.
  yield* startDisclosureRun(id, "admin").pipe(
    Effect.catchTags({ RunInProgress: refused, DuplicateRunId: refused }),
    importingAsConflict
  )
  return { id }
})
