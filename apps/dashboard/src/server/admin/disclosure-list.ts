// The Disclosure list, /admin/disclosures/list (spec apinrdw/kumora#1132,
// ticket #1133): a page of the disclosure archive's disclosures for an admin.
import { DateTime, Effect } from "effect"

import type { DisclosureListSearch } from "@/lib/disclosure-list-search"
import type { FileRoutesByFullPath } from "@/routeTree.gen"
import { authorizeArchive } from "@/server/admin/archive-access"
import { timePart } from "@/server/admin/part-timing"
import { disclosureList } from "@/server/disclosures/disclosure-list"
import type { DisclosureKey } from "@/server/disclosures/key"
import { parsedRows } from "@/server/disclosures/parsed-rows"

const DISCLOSURE_LIST_PATH =
  "/admin/disclosures/list" satisfies keyof FileRoutesByFullPath

export const disclosureListPage = Effect.fn("disclosureListPage")(function* (
  headers: Headers,
  search: DisclosureListSearch
) {
  yield* authorizeArchive(
    headers,
    "admin.view-disclosure-archive",
    DISCLOSURE_LIST_PATH
  )
  return yield* disclosureList(search, yield* DateTime.now).pipe(
    timePart("disclosure-list", "list")
  )
})

// The rows the parse runs stored of one listed disclosure, read when its row
// opens.
export const disclosureParsedRowsPage = Effect.fn("disclosureParsedRowsPage")(
  function* (headers: Headers, disclosure: DisclosureKey) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      DISCLOSURE_LIST_PATH
    )
    return yield* parsedRows(disclosure).pipe(
      timePart("disclosure-list", "parsed rows")
    )
  }
)
