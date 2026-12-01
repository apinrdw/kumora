// The disclosure runs of /admin/disclosures' run log older than those its
// page load holds (spec apinrdw/kumora#854, ticket #857).
import { DateTime, Effect } from "effect"

import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import { olderDisclosureRuns } from "@/server/disclosures/runs"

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
