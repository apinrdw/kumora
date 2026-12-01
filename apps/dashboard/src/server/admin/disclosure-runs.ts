// What /admin/disclosures' run log reads past its page load: the older runs
// and an opened run (spec apinrdw/kumora#854, tickets #857 and #858).
import { NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import type { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { DisclosureRunResult } from "@/server/disclosures/run-result"
import {
  disclosureRunById,
  olderDisclosureRuns,
} from "@/server/disclosures/runs"

const timed = (part: string) => timePart("disclosures", part)

export const olderDisclosureRunsPage = Effect.fn("olderDisclosureRunsPage")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      DISCLOSURES_PATH
    )
    const { olderRuns } = yield* readPage(
      { olderRuns: yield* olderDisclosureRuns(yield* DateTime.now) },
      timed
    ).pipe(importingAsConflict)
    return olderRuns
  }
)

// A run the log opened, with its whole record.
export interface OpenedDisclosureRun {
  readonly run: RunView<DisclosureRunResult>
  // When it was read, for a running run's time so far: an ISO instant.
  readonly now: string
}

const timedRun = (part: string) => timePart("disclosure run", part)

// Read when it opens, as the log itself reads only summaries.
export const openedDisclosureRun = Effect.fn("openedDisclosureRun")(function* (
  headers: Headers,
  id: RunId
) {
  yield* authorizeArchive(
    headers,
    "admin.view-disclosure-archive",
    DISCLOSURES_PATH
  ).pipe(timedRun("authorize"))
  const now = DateTime.formatIso(yield* DateTime.now)
  const { run } = yield* readPage(
    { run: disclosureRunById(id) },
    timedRun
  ).pipe(importingAsConflict)
  return run === undefined
    ? yield* new NotFound({ message: "This run is no longer recorded." })
    : ({ run, now } satisfies OpenedDisclosureRun)
})
