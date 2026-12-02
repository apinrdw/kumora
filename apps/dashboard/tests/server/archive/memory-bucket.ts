// An in-memory archive bucket. `puts` logs every write in order,
// so a test can tell a rewrite from an untouched object. `failPut`, when
// set, fails the next `put` of a key it matches, once, as a transient R2
// error; `refusePut` refuses every put of a key it matches, as long as it is
// set, and `failGet` every `get`. `listed` logs every key a listing returned, `gets` every key read.
import { Clock, Effect, Layer, Stream } from "effect"

import {
  ArchiveBucket,
  BucketError,
  checkListed,
  type PutOptions,
} from "@/server/archive/bucket"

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
  // Bytes, as R2 counts them.
  const sizeOf = (object: StoredObject) =>
    object.bytes?.length ?? new TextEncoder().encode(object.body).length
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
        size: (key) =>
          Effect.sync(() => {
            const object = objects.get(key)
            return object === undefined ? undefined : sizeOf(object)
          }),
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
          Effect.sync(() => {
            gets.push(key)
            const object = objects.get(key)
            return object === undefined
              ? undefined
              : (object.bytes ?? new TextEncoder().encode(object.body))
          }),
        put: (key, body, options) =>
          Effect.gen(function* () {
            yield* refuse(key)
            write(key, body, options, yield* Clock.currentTimeMillis)
          }),
        // The whole body, in one write once it has all streamed in, which
        // leaves the object its key holds, as R2's adapter does.
        putStreamIfAbsent: (key, body, options) =>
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
            yield* refuse(key)
            const held = objects.get(key)
            if (held !== undefined) return sizeOf(held)
            write(key, bytes, options, yield* Clock.currentTimeMillis)
            return bytes.length
          }),
      })
    ),
  }
  return bucket
}
