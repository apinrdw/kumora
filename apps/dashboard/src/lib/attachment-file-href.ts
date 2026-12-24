// Where the dashboard serves a stored attachment's file to an admin
// (src/routes/admin/disclosures/file.ts): the disclosure key and the
// attachment's path on IDX, in the search. Shared by the Disclosure list,
// which writes the address, and the route, which reads it, so it holds no
// server code. Not in the path: a key holds slashes, and a path with an
// encoded slash is one sign-in would not send the visitor back to
// (safeRedirect, redirect.ts).
import { Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import type { DisclosureKey } from "@/server/disclosures/key"

const ATTACHMENT_FILE_PATH =
  "/admin/disclosures/file" satisfies keyof FileRoutesByFullPath

// The search params' names, which the href writes and the route reads.
const KEY = "key"
const PATH = "path"

export const attachmentFileHref = Effect.fnUntraced(function* (
  key: DisclosureKey,
  path: string
) {
  return `${ATTACHMENT_FILE_PATH}?${new URLSearchParams({ [KEY]: key, [PATH]: path }).toString()}`
})

// The key and path the search of a request to that address names, as
// written; null for one it doesn't name. Neither is checked: the route does.
export const attachmentFileOf = Effect.fnUntraced(function* (
  search: URLSearchParams
) {
  return { key: search.get(KEY), path: search.get(PATH) }
})
