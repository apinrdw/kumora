// What /admin/disclosures' run log reads past its page load: the older runs
// and an opened run (spec apinrdw/kumora#854, tickets #857 and #858).
import { DateTime, Effect } from "effect"

import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { type OpenedRun, openedRun } from "@/server/admin/opened-run"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import type { RunId } from "@/server/archive/run"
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

// A run the log opened.
export type OpenedDisclosureRun = OpenedRun<DisclosureRunResult>

export const openedDisclosureRun = Effect.fn("openedDisclosureRun")(
  (headers: Headers, id: RunId) =>
    openedRun(headers, "disclosure run", (timedRun) =>
      readPage({ run: disclosureRunById(id) }, timedRun)
    )
)
