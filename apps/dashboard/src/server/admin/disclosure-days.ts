// One disclosure day for /admin/disclosures, read as a reader opens it
// (spec apinrdw/kumora#854, ticket #855).
import type { WibDate } from "@workspace/relay"
import { NotFound } from "@workspace/server"
import { DateTime, Effect, Option } from "effect"

import { authorizeArchive } from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { timePart } from "@/server/admin/part-timing"
import { disclosureDayDetail } from "@/server/disclosures/day-detail"

export const disclosureDayPage = Effect.fn("disclosureDayPage")(function* (
  headers: Headers,
  day: WibDate
) {
  yield* authorizeArchive(
    headers,
    "admin.view-disclosure-archive",
    DISCLOSURES_PATH
  )
  const detail = yield* disclosureDayDetail(day, yield* DateTime.now).pipe(
    timePart("disclosures", "day")
  )
  if (Option.isNone(detail)) return yield* new NotFound({ message: "" })
  return detail.value
})
