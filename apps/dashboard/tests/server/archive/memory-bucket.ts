// An in-memory archive bucket. `puts` logs every write in order,
// so a test can tell a rewrite from an untouched object. `failPut`, when
// set, fails the next `put` of a key it matches, once, as a transient R2
// error; `refusePut` refuses every put of a key it matches, as long as it is
// set, and `failGet` every `get`, `getStream` and `getBytes`, which a test may use to
// change an object as it is read. Both reach putIfAbsent's writes and
// putBlob's, whose key is the blob's. `listed` logs every key a listing returned, `gets` every key read.
import { Clock, Effect, Layer, Stream } from "effect"

import {
  ArchiveBucket,
  BLOBS_PREFIX,
  BucketError,
  checkListed,
  type PutOptions,
} from "@/server/archive/bucket"
import { sha256Hex } from "@/server/archive/hash"

export interface StoredObject {
  readonly body: string
  // The bytes written, when they were bytes; `body` is their UTF-8 reading.
  readonly bytes?: Uint8Array | undefined
  readonly contentType: string
  readonly customMetadata: Readonly<Record<string, string>>
  // When it was written, in epoch ms; an object seeded without one lists as
  // written just now.
  readonly uploaded?: number | undefined
}

export interface MemoryBucket {
  readonly objects: Map<string, StoredObject>
  readonly puts: Array<string>
  readonly listed: Array<string>
  readonly gets: Array<string>
  failPut: ((key: string) => boolean) | undefined
  failGet: ((key: string) => boolean) | undefined
  refusePut: ((key: string) => boolean) | undefined
  // The file an attachment's object holds: the blob a pointer names, by the
  // SHA-256 in its custom metadata, or the object itself.
  readonly fileAt: (key: string) => StoredObject | undefined
  readonly layer: Layer.Layer<ArchiveBucket>
}

export const memoryBucket = (): MemoryBucket => {
  const objects = new Map<string, StoredObject>()
  const puts: Array<string> = []
  const listed: Array<string> = []
  const gets: Array<string> = []
  const write = (
    key: string,
    body: Uint8Array | string,
    { contentType, customMetadata = {} }: PutOptions,
    uploaded: number
  ) => {
    puts.push(key)
    objects.set(key, {
      body: typeof body === "string" ? body : new TextDecoder().decode(body),
      bytes: typeof body === "string" ? undefined : body,
      contentType,
      customMetadata,
      uploaded,
    })
  }
  const bytesOf = (object: StoredObject) =>
    object.bytes ?? new TextEncoder().encode(object.body)
  // Bytes, as R2 counts them.
  const sizeOf = (object: StoredObject) => bytesOf(object).length
  const refuse = Effect.fnUntraced(function* (key: string) {
    const once = bucket.failPut?.(key) === true
    if (once) bucket.failPut = undefined
    if (once || bucket.refusePut?.(key) === true)
      return yield* new BucketError({
        operation: "put",
        key,
        cause: new Error("R2 is unavailable"),
      })
  })
  const bucket: MemoryBucket = {
    objects,
    puts,
    listed,
    gets,
    failPut: undefined,
    failGet: undefined,
    refusePut: undefined,
    fileAt: (key) => {
      const object = objects.get(key)
      const sha256 = object?.customMetadata["sha256"]
      return sha256 === undefined ? object : objects.get(`blobs/${sha256}`)
    },
    layer: Layer.succeed(
      ArchiveBucket,
      ArchiveBucket.of({
        list: (prefix, { startAfter = "" } = {}) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const matching = [...objects]
              .filter(([key]) => key.startsWith(prefix) && key > startAfter)
              // In key order, as R2 lists.
              .sort(([a], [b]) => (a < b ? -1 : 1))
            yield* checkListed(prefix, matching.length)
            return matching.map(([key, object]) => {
              listed.push(key)
              return {
                key,
                size: sizeOf(object),
                uploaded: new Date(object.uploaded ?? now),
                customMetadata: object.customMetadata,
              }
            })
          }),
        exists: (key) => Effect.sync(() => objects.has(key)),
        get: (key) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => {
            gets.push(key)
            if (bucket.failGet?.(key) === true)
              return Effect.fail(
                new BucketError({
                  operation: "get",
                  key,
                  cause: new Error("R2 is unavailable"),
                })
              )
            const object = objects.get(key)
            return Effect.succeed(
              object === undefined
                ? undefined
                : {
                    body: object.body,
                    uploaded: new Date(object.uploaded ?? now),
                  }
            )
          }),
        getBytes: (key) =>
          Effect.suspend(() => {
            gets.push(key)
            if (bucket.failGet?.(key) === true)
              return Effect.fail(
                new BucketError({
                  operation: "get",
                  key,
                  cause: new Error("R2 is unavailable"),
                })
              )
            const object = objects.get(key)
            return Effect.succeed(
              object === undefined ? undefined : bytesOf(object)
            )
          }),
        put: (key, body, options) =>
          Effect.gen(function* () {
            yield* refuse(key)
            write(key, body, options, yield* Clock.currentTimeMillis)
          }),
        putIfAbsent: (key, body, options) =>
          Effect.gen(function* () {
            yield* refuse(key)
            if (objects.has(key)) return false
            write(key, body, options, yield* Clock.currentTimeMillis)
            return true
          }),
        head: (key) =>
          Effect.sync(() => {
            const object = objects.get(key)
            return object === undefined
              ? undefined
              : { size: sizeOf(object), customMetadata: object.customMetadata }
          }),
        getStream: (key) =>
          Effect.suspend(() => {
            gets.push(key)
            if (bucket.failGet?.(key) === true)
              return Effect.fail(
                new BucketError({
                  operation: "get",
                  key,
                  cause: new Error("R2 is unavailable"),
                })
              )
            const object = objects.get(key)
            return Effect.succeed(
              object === undefined
                ? undefined
                : {
                    body: Stream.make(bytesOf(object)),
                    contentType: object.contentType,
                    size: sizeOf(object),
                    customMetadata: object.customMetadata,
                  }
            )
          }),
        // The whole body, hashed and written in one write once it has all
        // streamed in, which leaves the blob its key holds, as R2's adapter
        // does.
        putBlob: (body, { contentType }) =>
          Effect.gen(function* () {
            const chunks = yield* Stream.runCollect(body)
            const bytes = new Uint8Array(
              chunks.reduce((size, chunk) => size + chunk.length, 0)
            )
            let offset = 0
            for (const chunk of chunks) {
              bytes.set(chunk, offset)
              offset += chunk.length
            }
            const sha256 = yield* sha256Hex(bytes)
            const key = `${BLOBS_PREFIX}${sha256}`
            yield* refuse(key)
            if (!objects.has(key))
              write(key, bytes, { contentType }, yield* Clock.currentTimeMillis)
            return { key, bytes: bytes.length, sha256 }
          }),
      })
    ),
  }
  return bucket
}
