// The disclosure archive's admin page, /admin/disclosures: the last
// disclosure run, Run now, the recent days and runs, the coverage by
// disclosure day and the unavailable attachments (specs apinrdw/kumora#715
// and #854, tickets #716, #718, #719 and #856).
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
import { disclosureRunIdAt } from "@/server/disclosures/run-result"
import {
  lastDisclosureRun,
  recentDisclosureRuns,
  startDisclosureRun,
} from "@/server/disclosures/runs"
import { nextDisclosureRun } from "@/server/disclosures/schedule"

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
    const read = yield* readPage(
      {
        lastRun: lastDisclosureRun,
        recentRuns: yield* recentDisclosureRuns(now),
        recentDays: yield* recentDisclosureDays(now),
        coverage: disclosureCoverage(now),
        unavailable: unavailableAttachmentsRead,
      },
      timed
    ).pipe(timed("reads"), importingAsConflict)
    return {
      coverage: read.coverage,
      lastRun: read.lastRun,
      nextRun: (yield* nextDisclosureRun(
        DateTime.toDateUtc(now)
      )).toISOString(),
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
