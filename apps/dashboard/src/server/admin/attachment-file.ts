// The stored file route (spec apinrdw/kumora#1132, ticket #1135): a stored
// attachment's file, streamed from the disclosure archive's bucket to an
// admin. It follows the attachment's pointer to its blob, or reads the whole
// copy the attachment migration run hasn't moved yet (attachment-file.ts),
// and never fetches from IDX. The route is src/routes/admin/disclosures/file.ts.
import { NotFound } from "@workspace/server"
import { Effect, Schema, Stream } from "effect"

import { authorizeArchive } from "@/server/admin/archive-access"
import { ArchiveBucket, BucketError } from "@/server/archive/bucket"
import { heldFile } from "@/server/disclosures/attachment-file"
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
    const key = url.searchParams.get("key")
    const path = url.searchParams.get("path")?.replace(/^\/+/, "") ?? ""
    if (key === null || !isDisclosureKey(key) || path === "")
      return yield* notFound
    const file = yield* heldFile(yield* attachmentKey(key, path))
    if (file === undefined) return yield* notFound
    const object = yield* (yield* ArchiveBucket).getStream(file.objectKey)
    // A pointer is written only after its blob, and no blob is deleted.
    if (object === undefined)
      return yield* new BucketError({
        operation: "get",
        key: file.objectKey,
        cause: new Error("A pointer's blob is missing"),
      })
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
        // A stored file never changes (ADR 0137), and only an admin reads it.
        "cache-control": "private, max-age=31536000, immutable",
      },
    })
  }
)
