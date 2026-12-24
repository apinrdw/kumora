// The stored file route (spec apinrdw/kumora#1132, ticket #1135): a stored
// attachment's file, streamed from the disclosure archive's bucket to an
// admin. It follows the attachment's pointer to its blob, or reads the whole
// copy the attachment migration run hasn't moved yet (openFile in
// ../disclosures/attachment-file.ts), and never fetches from IDX. The route
// is src/routes/admin/disclosures/file.ts.
import { NotFound } from "@workspace/server"
import { Effect, Schema, Stream } from "effect"

import { attachmentFileOf } from "@/lib/attachment-file-href"
import { authorizeArchive } from "@/server/admin/archive-access"
import { openFile } from "@/server/disclosures/attachment-file"
import {
  attachmentFileName,
  attachmentKey,
  DisclosureKey,
} from "@/server/disclosures/key"

// The files a browser shows inline without running anything of the file's
// on the dashboard's origin. Any other, such as an HTML page or an SVG,
// whose content type is IDX's, downloads instead.
const SHOWN_INLINE =
  /^(application\/pdf|text\/plain|image\/(png|jpeg|gif|webp))(;|$)/i

const notFound = new NotFound({ message: "" })

// `name` as RFC 5987 writes a header parameter, which leaves fewer
// characters bare than encodeURIComponent does.
const rfc5987 = Effect.fnUntraced(function* (name: string) {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
})

const isDisclosureKey = Schema.is(DisclosureKey)

// `url` is the request's: ATTACHMENT_FILE_PATH with the disclosure key and
// the attachment's path in its search (src/lib/attachment-file-href.ts).
export const attachmentFileResponse = Effect.fn("attachmentFileResponse")(
  function* (headers: Headers, url: URL) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      `${url.pathname}${url.search}`
    )
    const { key, path: named } = yield* attachmentFileOf(url.searchParams)
    const path = named?.replace(/^\/+/, "") ?? ""
    if (key === null || !isDisclosureKey(key) || path === "")
      return yield* notFound
    // The file, through the pointer its object may be.
    // Decision: a disclosure attachment points to its file, stored once by SHA-256
    // (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
    const object = yield* openFile(yield* attachmentKey(key, path))
    if (object === undefined) return yield* notFound
    const filename = yield* rfc5987(yield* attachmentFileName(path))
    const disposition = SHOWN_INLINE.test(object.contentType)
      ? "inline"
      : "attachment"
    return new Response(Stream.toReadableStream(object.body), {
      headers: {
        "content-type": object.contentType,
        "content-length": String(object.size),
        "content-disposition": `${disposition}; filename*=UTF-8''${filename}`,
        "x-content-type-options": "nosniff",
        // Only an admin reads it, and a stored file never changes.
        // Decision: a stored disclosure version or attachment is never fetched again
        // (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
        "cache-control": "private, max-age=31536000, immutable",
      },
    })
  }
)
