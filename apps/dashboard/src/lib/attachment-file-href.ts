// Where the dashboard serves a stored attachment's file to an admin
// (src/routes/admin/disclosures/file.ts): the disclosure key and the
// attachment's path on IDX, in the search. Shared by the Disclosure list and
// the route, so it holds no server code. Not in the path: a key holds
// slashes, and a path with an encoded slash is one sign-in would not send
// the visitor back to (safeRedirect, redirect.ts).
import { Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import type { DisclosureKey } from "@/server/disclosures/key"

const ATTACHMENT_FILE_PATH =
  "/admin/disclosures/file" satisfies keyof FileRoutesByFullPath

export const attachmentFileHref = Effect.fnUntraced(function* (
  key: DisclosureKey,
  path: string
) {
  return `${ATTACHMENT_FILE_PATH}?${new URLSearchParams({ key, path }).toString()}`
})
