// Where an attachment's file is in the disclosure archive's bucket: stored
// once at its blob key, `blobs/<its SHA-256>`, with an empty pointer at the
// attachment's own key (key.ts) whose custom metadata names the blob. An
// attachment stored before pointers is a whole copy at its own key, with no
// such metadata, until the attachment migration run moves it.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
import { Effect, type Stream } from "effect"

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

// The file `head`, the object at `key`, holds: the blob its pointer names,
// or, with no SHA-256 in its metadata, itself. A pointer's metadata is the
// archive's own writing; one that doesn't read as a hash and a size fails
// rather than be taken for a copy.
const fileOf = Effect.fnUntraced(function* (key: string, head: HeadObject) {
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

// What the object at `key` is: a pointer, a whole copy, or nothing.
const objectAt = Effect.fnUntraced(function* (key: string) {
  const head = yield* (yield* ArchiveBucket).head(key)
  if (head === undefined) return undefined
  return {
    pointer: head.customMetadata["sha256"] !== undefined,
    file: yield* fileOf(key, head),
  }
})

// The file the object at `key` holds, following its pointer; undefined
// when there is no object at `key`.
export const heldFile = (key: string) =>
  Effect.map(objectAt(key), (held) => held?.file)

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

// Moves the stored attachment at `key` onto its blob, the attachment
// migration run's one change to what is stored, in this order: the blob,
// then a pointer in place of the whole copy (a plain put, as it replaces
// the copy), so whenever it is cut off the attachment's file is still
// there, at its copy or its blob. One already a pointer is left as it is.
// Answers the file it now holds; undefined when `key` holds no object.
export const moveToBlob = Effect.fnUntraced(function* (key: string) {
  const held = yield* objectAt(key)
  if (held === undefined) return undefined
  if (held.pointer) return held.file
  const bucket = yield* ArchiveBucket
  const copy = yield* bucket.getStream(key)
  if (copy === undefined) return undefined
  const blob = yield* storeBlob(copy.body, copy.contentType)
  yield* bucket.put(key, new Uint8Array(0), {
    contentType: copy.contentType,
    customMetadata: pointerTo(blob),
  })
  return { objectKey: blob.key, bytes: blob.bytes }
})
