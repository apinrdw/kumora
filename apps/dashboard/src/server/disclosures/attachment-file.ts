// Where an attachment's file is in the disclosure archive's bucket: stored
// once at its blob key, `blobs/<its SHA-256>`, with an empty pointer at the
// attachment's own key (key.ts) whose custom metadata names the blob. An
// attachment stored before pointers is a whole copy at its own key, with no
// such metadata, until the attachment migration run moves it.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
import { Effect, Stream } from "effect"

import { collectCapped } from "../archive/capped-body.ts"

import {
  ArchiveBucket,
  BLOBS_PREFIX,
  BucketError,
  type HeadObject,
  type StoredBlob,
} from "../archive/bucket.ts"

// The file an attachment's object holds: where its bytes are, and how many.
export interface AttachmentFile {
  readonly objectKey: string
  readonly bytes: number
}

const SHA256 = /^[0-9a-f]{64}$/

// The SHA-256 of the file at `objectKey`, an attachment's in the index:
// its blob's, or null for a whole copy stored before pointers, which names
// none.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const blobSha256 = Effect.fnUntraced(function* (objectKey: string) {
  const sha256 = objectKey.startsWith(BLOBS_PREFIX)
    ? objectKey.slice(BLOBS_PREFIX.length)
    : ""
  return SHA256.test(sha256) ? sha256 : null
})

// The file `head`, the object at `key`, holds: the blob its pointer names,
// or, with no SHA-256 in its metadata, itself. A pointer's metadata is the
// archive's own writing; one that doesn't read as a hash and a size fails
// rather than be taken for a copy.
const pointedFile = Effect.fnUntraced(function* (
  key: string,
  head: HeadObject
) {
  const { sha256, bytes } = head.customMetadata
  if (sha256 === undefined) return { objectKey: key, bytes: head.size }
  const size = Number(bytes)
  if (!SHA256.test(sha256) || !Number.isSafeInteger(size) || size < 0)
    return yield* new BucketError({
      operation: "head",
      key,
      cause: new Error(`Not a pointer's metadata: ${sha256}, ${bytes}`),
    })
  return { objectKey: `${BLOBS_PREFIX}${sha256}`, bytes: size }
})

// A pointer's custom metadata.
const pointerTo = ({ sha256, bytes }: StoredBlob) => ({
  sha256,
  bytes: String(bytes),
})

// The file the object at `key` holds, following its pointer; undefined
// when there is no object at `key`.
export const heldFile = Effect.fnUntraced(function* (key: string) {
  const head = yield* (yield* ArchiveBucket).head(key)
  return head === undefined ? undefined : yield* pointedFile(key, head)
})

// The file the object at `key` holds, as it streams out, with its size and
// content type; undefined when there is no object at `key`. Whether the
// object is a pointer is read with its bytes, in one read, as moveToBlob
// does: the attachment migration run may put a pointer in a whole copy's
// place at any moment, and a copy that an earlier read found would then be
// read as an empty file. The blob is a second read, of an object that can't
// change under it: a pointer is written only after its blob, an attachment's
// pointers all name the blob of the same bytes, and no blob is overwritten
// or deleted.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
export const openFile = Effect.fnUntraced(function* (key: string) {
  const bucket = yield* ArchiveBucket
  const object = yield* bucket.getStream(key)
  if (object === undefined) return undefined
  if (object.customMetadata["sha256"] === undefined) return object
  // A pointer's body is empty: read it out so its connection is let go.
  yield* Stream.runDrain(object.body)
  const { objectKey } = yield* pointedFile(key, object)
  const blob = yield* bucket.getStream(objectKey)
  if (blob === undefined)
    return yield* new BucketError({
      operation: "get",
      key: objectKey,
      cause: new Error("A pointer's blob is missing"),
    })
  return blob
})

// The bytes of the file at `key`, through openFile; undefined when there is
// no object at `key`. A file over `maxBytes` fails with `over()`: refused by
// its size before any of it is read, and stopped at `maxBytes` as it streams.
export const readFile = Effect.fnUntraced(function* <Over>(
  key: string,
  maxBytes: number,
  over: () => Over
) {
  const file = yield* openFile(key)
  if (file === undefined) return undefined
  if (file.size > maxBytes) return yield* Effect.fail(over())
  return yield* collectCapped(file.body, maxBytes, over)
})

// Streams `body` into its blob and answers it.
const storeBlob = <E>(
  body: Stream.Stream<Uint8Array, E>,
  contentType: string
) =>
  Effect.flatMap(ArchiveBucket, (bucket) =>
    bucket.putBlob(body, { contentType })
  )

// Stores `body` as an attachment's file: its blob first, then the pointer at
// `key` only while `key` is empty, so no pointer is ever without its blob.
// Of writers of one attachment the first's pointer stays, and each answers
// the file `key` then holds.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
export const storeFile = Effect.fnUntraced(function* <E>(
  key: string,
  body: Stream.Stream<Uint8Array, E>,
  contentType: string
) {
  const blob = yield* storeBlob(body, contentType)
  const wrote = yield* (yield* ArchiveBucket).putIfAbsent(
    key,
    new Uint8Array(0),
    { contentType, customMetadata: pointerTo(blob) }
  )
  if (wrote) return { objectKey: blob.key, bytes: blob.bytes }
  const held = yield* heldFile(key)
  if (held === undefined)
    return yield* new BucketError({
      operation: "put",
      key,
      cause: new Error("R2 refused the put for an object it doesn't hold"),
    })
  return held
})

// Moves the attachment at `key` onto its blob, the attachment migration
// run's one change to what is stored, in this order: the blob, then a
// pointer in place of the whole copy (a plain put, as it replaces the copy),
// so whenever it is cut off the attachment's file is still there, at its
// copy or its blob. Whether `key` holds a copy is read with its bytes, in
// one read: a pointer another mover wrote meanwhile is never taken for a
// copy, and is left as it is. Another mover's pointer written after that
// read names the blob of the same bytes, which this one writes again.
// Answers the file `key` now holds, and whether it was a copy; undefined
// when `key` holds no object.
export const moveToBlob = Effect.fnUntraced(function* (key: string) {
  const bucket = yield* ArchiveBucket
  const object = yield* bucket.getStream(key)
  if (object === undefined) return undefined
  if (object.customMetadata["sha256"] !== undefined)
    return { file: yield* pointedFile(key, object), wasCopy: false }
  const blob = yield* storeBlob(object.body, object.contentType)
  yield* bucket.put(key, new Uint8Array(0), {
    contentType: object.contentType,
    customMetadata: pointerTo(blob),
  })
  return { file: { objectKey: blob.key, bytes: blob.bytes }, wasCopy: true }
})
