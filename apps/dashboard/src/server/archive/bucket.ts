// An archive's R2 bucket, as its runs and its admin page use it. Each archive
// has its own bucket, which it provides as this service: bucket-r2.ts adapts
// an R2 binding; tests provide an in-memory one.
import { Context, Effect, Schema, Stream } from "effect"

import { storeFailure } from "../store-failure.ts"

export class BucketError extends Schema.TaggedError<BucketError>()(
  "BucketError",
  { operation: Schema.String, key: Schema.String, cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(
      storeFailure(`The bucket's ${this.operation}`, this.cause)
    )
  }
}

export interface ListedObject {
  readonly key: string
  readonly size: number
  // When R2 last wrote the object.
  readonly uploaded: Date
  readonly customMetadata: Readonly<Record<string, string>>
}

// The most objects a listing returns; past it, the listing fails. On
// 2026-11-14 reports/ holds ~300 objects (~150 files and their records). IDX
// adds ~24 files a month (docs/research/idx-kepemilikan-listing.md), so
// reports/ grows ~50 objects a month; runs/ is read 30 days at a time
// (history.ts).
// Decision: each step lists reports/ itself, at most 10,000 keys
// (apps/dashboard/docs/adr/0043-a-reports-listing-is-bounded-and-never-carried-between-steps.md)
export const MAX_LISTED_OBJECTS = 10_000

// Fails a listing of `prefix` that has passed MAX_LISTED_OBJECTS.
export const checkListed = Effect.fnUntraced(function* (
  prefix: string,
  count: number
) {
  if (count > MAX_LISTED_OBJECTS)
    return yield* new BucketError({
      operation: "list",
      key: prefix,
      cause: new Error(
        `More than ${MAX_LISTED_OBJECTS} objects under ${prefix}`
      ),
    })
})

export interface ListOptions {
  // Only keys after this one.
  readonly startAfter?: string
}

// An object as `get` reads it.
interface StoredObject {
  readonly body: string
  readonly uploaded: Date
}

// An object as `head` reads it.
export interface HeadObject {
  readonly size: number
  readonly customMetadata: Readonly<Record<string, string>>
}

// An object as `getStream` reads it: its metadata as of the same read as
// its bytes.
interface StreamedObject extends HeadObject {
  readonly body: Stream.Stream<Uint8Array, BucketError>
  readonly contentType: string
}

// A file `putBlob` wrote, or found written: its key, size and SHA-256 as
// lowercase hex.
export interface StoredBlob {
  readonly key: string
  readonly bytes: number
  readonly sha256: string
}

// Where each distinct file is stored once, at `blobs/<its SHA-256>`. Nothing
// under it is ever overwritten or deleted.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
export const BLOBS_PREFIX = "blobs/"

export interface PutOptions {
  readonly contentType: string
  readonly customMetadata?: Readonly<Record<string, string>>
}

export class ArchiveBucket extends Context.Service<
  ArchiveBucket,
  {
    // Every object under `prefix`, with its custom metadata, across pages,
    // in key order. Fails past MAX_LISTED_OBJECTS.
    readonly list: (
      prefix: string,
      options?: ListOptions
    ) => Effect.Effect<ReadonlyArray<ListedObject>, BucketError>
    readonly exists: (key: string) => Effect.Effect<boolean, BucketError>
    // Undefined when there is no object at `key`.
    readonly get: (
      key: string
    ) => Effect.Effect<StoredObject | undefined, BucketError>
    // A stored file's bytes, such as a report's .xlsx; undefined when there
    // is no object at `key`.
    readonly getBytes: (
      key: string
    ) => Effect.Effect<Uint8Array | undefined, BucketError>
    readonly put: (
      key: string,
      body: Uint8Array | string,
      options: PutOptions
    ) => Effect.Effect<void, BucketError>
    // Writes `body` at `key` only while `key` holds no object: the bucket
    // checks and writes in one step, so of any writers of one key the
    // first's object stays. Answers whether it wrote.
    // Decision: a stored disclosure version or attachment is never fetched again
    // (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
    readonly putIfAbsent: (
      key: string,
      body: Uint8Array | string,
      options: PutOptions
    ) => Effect.Effect<boolean, BucketError>
    // The object at `key`'s size and custom metadata, without its bytes;
    // undefined when there is none.
    readonly head: (
      key: string
    ) => Effect.Effect<HeadObject | undefined, BucketError>
    // The object at `key`'s bytes as they stream out, with its size, custom
    // metadata and content type from the same read; undefined when there is
    // none.
    readonly getStream: (
      key: string
    ) => Effect.Effect<StreamedObject | undefined, BucketError>
    // Writes `body` as it streams in at its blob key, `blobs/<its SHA-256>`,
    // holding PUT_PART_BYTES of it at most, whatever its size, unless that
    // key holds an object: the same hash is the same bytes, so the blob is
    // there either way. Answers the blob. A body that fails, or a write that
    // does, writes no blob.
    // Decision: a disclosure attachment points to its file, stored once by SHA-256
    // (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
    readonly putBlob: <E>(
      body: Stream.Stream<Uint8Array, E>,
      options: Pick<PutOptions, "contentType">
    ) => Effect.Effect<StoredBlob, BucketError | E>
  }
>()("dashboard/archive/ArchiveBucket") {}

// The bytes of a body putBlob holds at once: a body up to this size is one
// put; a longer one a multipart upload of parts this size, the last shorter.
// R2 takes parts of 5 MiB to 5 GiB, all but the last the same size, and one
// put of up to 5 GiB, which is the longest body putBlob writes
// (STAGING_PREFIX).
export const PUT_PART_BYTES = 8 * 1024 * 1024

// Where putBlob keeps a body over one part until one put copies it to its
// blob key, at `staging/<a random id>`: its hash, and so its key, is known
// only once it has all streamed in. R2 checks that a key is empty only in a
// put, never when it completes a multipart upload, and a put takes a body as
// it streams in only at a known length, which an object the bucket holds
// has. The staged object is deleted once copied or refused; a Worker cut off
// in between leaves it, and nothing reads it.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
export const STAGING_PREFIX = "staging/"

// Fills parts of `partBytes` from `body` as it streams in, and hands each
// full one but the last to `part`, numbered from 1, before reading on.
// Answers the last part, at most `partBytes` and empty only for an empty
// body, and the body's size.
export const forEachPart = Effect.fnUntraced(function* <E, E2, R>(
  body: Stream.Stream<Uint8Array, E>,
  partBytes: number,
  part: (bytes: Uint8Array, partNumber: number) => Effect.Effect<void, E2, R>
) {
  let buffer = new Uint8Array(partBytes)
  let filled = 0
  let parts = 0
  let size = 0
  yield* Stream.runForEach(
    body,
    Effect.fnUntraced(function* (chunk) {
      size += chunk.length
      for (let offset = 0; offset < chunk.length;) {
        // A full part is handed on only once more follows it, so a body of
        // exactly one part is still one put.
        if (filled === partBytes) {
          parts += 1
          yield* part(buffer, parts)
          buffer = new Uint8Array(partBytes)
          filled = 0
        }
        const take = Math.min(partBytes - filled, chunk.length - offset)
        buffer.set(chunk.subarray(offset, offset + take), filled)
        filled += take
        offset += take
      }
    })
  )
  return { rest: buffer.subarray(0, filled), size }
})
