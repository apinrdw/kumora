import { assert, describe, it } from "@effect/vitest"
import { WorkerEnv } from "@workspace/server"
import { Effect, Layer, Result, Stream } from "effect"

import {
  ArchiveBucket,
  MAX_LISTED_OBJECTS,
  PUT_PART_BYTES,
} from "@/server/archive/bucket"
import { sha256Hex } from "@/server/archive/hash"
import { archiveBucketR2 } from "@/server/shareholding/bindings"

// An R2 binding that lists `count` keys under reports/, 1000 to a page as R2
// does.
const listingOf = (count: number) => {
  const keys = Array.from(
    { length: count },
    (_, index) => `reports/above-5/${String(index).padStart(6, "0")}.json`
  )
  const binding = {
    list: ({ prefix, cursor }: { prefix: string; cursor?: string }) =>
      Effect.runPromise(
        Effect.sync(() => {
          const matching = keys.filter((key) => key.startsWith(prefix))
          const from = Number(cursor ?? 0)
          const page = matching.slice(from, from + 1000)
          const truncated = from + 1000 < matching.length
          return {
            objects: page.map((key) => ({
              key,
              size: 1,
              uploaded: new Date(0),
              customMetadata: {},
            })),
            truncated,
            ...(truncated ? { cursor: String(from + 1000) } : {}),
          }
        })
      ),
  }
  return archiveBucketR2.pipe(
    Layer.provide(
      Layer.succeed(WorkerEnv)({
        SHAREHOLDING_ARCHIVE_BUCKET: binding,
      } as unknown as WorkerEnv["Service"])
    )
  )
}

const list = (prefix: string) =>
  Effect.flatMap(ArchiveBucket, (bucket) => bucket.list(prefix))

describe("the R2 archive bucket", () => {
  it.effect("lists every page of the largest listing it accepts", () =>
    Effect.gen(function* () {
      const objects = yield* list("reports/").pipe(
        Effect.provide(listingOf(MAX_LISTED_OBJECTS))
      )
      assert.strictEqual(objects.length, MAX_LISTED_OBJECTS)
      assert.strictEqual(objects.at(-1)?.key, "reports/above-5/009999.json")
    })
  )

  it.effect("fails a listing past the largest it accepts", () =>
    Effect.gen(function* () {
      const listed = yield* Effect.result(
        list("reports/").pipe(Effect.provide(listingOf(MAX_LISTED_OBJECTS + 1)))
      )
      assert.isTrue(Result.isFailure(listed), "the listing failed")
      if (Result.isFailure(listed))
        assert.include(String(listed.failure.cause), String(MAX_LISTED_OBJECTS))
    })
  )
})

// An R2 binding that holds what putBlob writes: `sizes` is each object's
// bytes by key, `metadata` its custom metadata, `writes` logs the calls in
// order and `parts` each part's size. A put is refused, with null, when it
// asks for an empty key (`if-none-match: *`) and the key holds an object, as
// R2 refuses it. `failCopy` fails a put of a staged body, once set, and
// `loseComplete` the completing of an upload R2 did complete, as when its
// answer is lost. A staging key is logged as `staging/*`, since each upload
// makes up its own. A body read back streams as that many zero bytes.
const STAGING = /^staging\/[^/]+$/

const writing = () => {
  const sizes = new Map<string, number>()
  const metadata = new Map<string, Record<string, string>>()
  const contentTypes = new Map<string, string>()
  const writes: Array<string> = []
  const parts: Array<number> = []
  const staged = new Set<string>()
  const bodies = new WeakMap<object, number>()
  const state = { failCopy: false, loseComplete: false }
  const named = (key: string) => {
    if (!STAGING.test(key)) return key
    staged.add(key)
    return "staging/*"
  }
  const call = <A>(run: () => A) => Effect.runPromise(Effect.sync(run))
  const binding = {
    head: (key: string) =>
      call(() => {
        const size = sizes.get(key)
        return size === undefined
          ? null
          : { size, customMetadata: metadata.get(key) ?? {} }
      }),
    get: (key: string) =>
      call(() => {
        const size = sizes.get(key)
        if (size === undefined) return null
        const body = new ReadableStream<Uint8Array>({
          pull: (controller) => {
            controller.enqueue(new Uint8Array(size))
            controller.close()
          },
        })
        bodies.set(body, size)
        writes.push(`get ${named(key)}`)
        return {
          body,
          size,
          httpMetadata: { contentType: contentTypes.get(key) ?? "" },
          customMetadata: metadata.get(key) ?? {},
        }
      }),
    put: (
      key: string,
      body: Uint8Array | string | object,
      {
        onlyIf,
        customMetadata,
        httpMetadata,
      }: {
        onlyIf?: Headers
        customMetadata: Record<string, string>
        httpMetadata: { contentType: string }
      }
    ) => {
      const copied =
        body instanceof Uint8Array || typeof body === "string"
          ? undefined
          : bodies.get(body)
      if (copied !== undefined && state.failCopy)
        return Effect.runPromise(Effect.fail(new Error("R2 is unavailable")))
      return call(() => {
        const once = onlyIf?.get("if-none-match") === "*"
        const size = copied ?? (body as Uint8Array).length
        writes.push(
          `put ${named(key)} ${size}${once ? " once" : ""}${copied === undefined ? "" : " copied"}`
        )
        if (once && sizes.has(key)) return null
        sizes.set(key, size)
        metadata.set(key, customMetadata)
        contentTypes.set(key, httpMetadata.contentType)
        return {}
      })
    },
    delete: (key: string) =>
      call(() => {
        writes.push(`delete ${named(key)}`)
        sizes.delete(key)
      }),
    createMultipartUpload: (key: string) =>
      call(() => {
        writes.push(`create ${named(key)}`)
        let size = 0
        return {
          uploadPart: (partNumber: number, value: Uint8Array) =>
            call(() => {
              parts.push(value.length)
              size += value.length
              return { partNumber, etag: `e${partNumber}` }
            }),
          complete: (uploaded: ReadonlyArray<{ partNumber: number }>) => {
            sizes.set(key, size)
            if (state.loseComplete)
              return Effect.runPromise(Effect.fail(new Error("reset")))
            return call(() => {
              writes.push(
                `complete ${uploaded.map(({ partNumber }) => partNumber).join(",")}`
              )
              return {}
            })
          },
          abort: () =>
            call(() => {
              writes.push("abort")
            }),
        }
      }),
  }
  const layer = archiveBucketR2.pipe(
    Layer.provide(
      Layer.succeed(WorkerEnv)({
        SHAREHOLDING_ARCHIVE_BUCKET: binding,
      } as unknown as WorkerEnv["Service"])
    )
  )
  return { sizes, metadata, writes, parts, staged, state, layer }
}

const MIB = 2 ** 20

// `size` bytes in chunks of 1 MiB, as a download streams in, each byte
// `fill`.
const bodyOf = (size: number, fill = 0) =>
  Stream.fromIterable(
    Array.from({ length: Math.ceil(size / MIB) }, (_, index) =>
      new Uint8Array(Math.min(MIB, size - index * MIB)).fill(fill)
    )
  )

// The blob key of `size` bytes of `fill`, from Web Crypto's hash of them
// whole.
const blobKeyOf = (size: number, fill = 0) =>
  Effect.map(
    sha256Hex(new Uint8Array(size).fill(fill)),
    (sha256) => `blobs/${sha256}`
  )

const putBlob = <E>(body: Stream.Stream<Uint8Array, E>) =>
  Effect.flatMap(ArchiveBucket, (bucket) =>
    bucket.putBlob(body, { contentType: "application/pdf" })
  )

// A body of three parts, the last shorter.
const LONG = 2 * PUT_PART_BYTES + 3 * MIB

describe("the R2 archive bucket's blob put", () => {
  it.effect(
    "writes a body within one part at its SHA-256 as one put, which R2 takes only for an empty key",
    () =>
      Effect.gen(function* () {
        const { writes, layer } = writing()
        const key = yield* blobKeyOf(PUT_PART_BYTES, 7)
        const blob = yield* putBlob(bodyOf(PUT_PART_BYTES, 7)).pipe(
          Effect.provide(layer)
        )
        assert.deepStrictEqual(blob, {
          key,
          bytes: PUT_PART_BYTES,
          sha256: key.slice("blobs/".length),
        })
        assert.deepStrictEqual(writes, [`put ${key} ${PUT_PART_BYTES} once`])
      })
  )

  it.effect("names bodies that differ in one byte apart", () =>
    Effect.gen(function* () {
      const { sizes, layer } = writing()
      const a = yield* putBlob(bodyOf(MIB, 1)).pipe(Effect.provide(layer))
      const b = yield* putBlob(bodyOf(MIB, 2)).pipe(Effect.provide(layer))
      assert.strictEqual(a.key, yield* blobKeyOf(MIB, 1))
      assert.strictEqual(b.key, yield* blobKeyOf(MIB, 2))
      assert.strictEqual(sizes.size, 2)
    })
  )

  it.effect("leaves the blob its key holds, and answers it", () =>
    Effect.gen(function* () {
      const { sizes, writes, layer } = writing()
      const key = yield* blobKeyOf(MIB)
      sizes.set(key, MIB)
      const blob = yield* putBlob(bodyOf(MIB)).pipe(Effect.provide(layer))
      assert.strictEqual(blob.key, key)
      assert.strictEqual(blob.bytes, MIB)
      assert.deepStrictEqual(writes, [`put ${key} ${MIB} once`])
      assert.deepStrictEqual([...sizes], [[key, MIB]])
    })
  )

  it.effect(
    "hashes a longer body as it uploads in parts of one size to a staging key, copies it to its empty blob key in one put, and deletes the staged body",
    () =>
      Effect.gen(function* () {
        const { sizes, writes, parts, staged, layer } = writing()
        const key = yield* blobKeyOf(LONG)
        assert.deepInclude(
          yield* putBlob(bodyOf(LONG)).pipe(Effect.provide(layer)),
          { key, bytes: LONG }
        )
        assert.deepStrictEqual(writes, [
          "create staging/*",
          "complete 1,2,3",
          "get staging/*",
          `put ${key} ${LONG} once copied`,
          "delete staging/*",
        ])
        assert.deepStrictEqual(parts, [PUT_PART_BYTES, PUT_PART_BYTES, 3 * MIB])
        assert.strictEqual(staged.size, 1, "one staging key")
        assert.deepStrictEqual([...sizes], [[key, LONG]])
      })
  )

  it.effect("stages each longer body at a key of its own", () =>
    Effect.gen(function* () {
      const { staged, layer } = writing()
      yield* putBlob(bodyOf(LONG)).pipe(Effect.provide(layer))
      yield* putBlob(bodyOf(LONG)).pipe(Effect.provide(layer))
      assert.strictEqual(staged.size, 2)
    })
  )

  it.effect(
    "leaves the blob its key holds when the body is a longer one, and deletes the staged body",
    () =>
      Effect.gen(function* () {
        const { sizes, layer } = writing()
        const key = yield* blobKeyOf(LONG)
        sizes.set(key, LONG)
        const blob = yield* putBlob(bodyOf(LONG)).pipe(Effect.provide(layer))
        assert.strictEqual(blob.key, key)
        assert.deepStrictEqual([...sizes], [[key, LONG]])
      })
  )

  it.effect("aborts the upload when the body fails partway", () =>
    Effect.gen(function* () {
      const { sizes, writes, layer } = writing()
      const failed = yield* Effect.flip(
        putBlob(
          Stream.concat(bodyOf(PUT_PART_BYTES + MIB), Stream.fail("reset"))
        ).pipe(Effect.provide(layer))
      )
      assert.strictEqual(failed, "reset")
      assert.deepStrictEqual(writes, [
        "create staging/*",
        "abort",
        "delete staging/*",
      ])
      assert.deepStrictEqual([...sizes], [])
    })
  )

  it.effect(
    "deletes the staged body when R2 completed its upload and the answer was lost",
    () =>
      Effect.gen(function* () {
        const { sizes, state, layer } = writing()
        state.loseComplete = true
        const failed = yield* Effect.flip(
          putBlob(bodyOf(LONG)).pipe(Effect.provide(layer))
        )
        assert.strictEqual(failed._tag, "BucketError")
        assert.deepStrictEqual([...sizes], [])
      })
  )

  it.effect("deletes the staged body when its copy fails", () =>
    Effect.gen(function* () {
      const { sizes, state, layer } = writing()
      state.failCopy = true
      const failed = yield* Effect.flip(
        putBlob(bodyOf(LONG)).pipe(Effect.provide(layer))
      )
      assert.strictEqual(failed._tag, "BucketError")
      assert.deepStrictEqual([...sizes], [])
    })
  )
})

const KEY = "disclosures/x/files/x.pdf"

const onBucket = <A, E>(
  layer: Layer.Layer<ArchiveBucket>,
  use: (bucket: ArchiveBucket["Service"]) => Effect.Effect<A, E>
) => Effect.flatMap(ArchiveBucket, use).pipe(Effect.provide(layer))

describe("the R2 archive bucket's pointer calls", () => {
  it.effect(
    "writes an object only at an empty key, and answers whether it did",
    () =>
      Effect.gen(function* () {
        const { sizes, metadata, layer } = writing()
        const put = (sha256: string) =>
          onBucket(layer, (bucket) =>
            bucket.putIfAbsent(KEY, new Uint8Array(0), {
              contentType: "application/pdf",
              customMetadata: { sha256 },
            })
          )
        assert.isTrue(yield* put("a"))
        assert.isFalse(yield* put("b"))
        assert.strictEqual(sizes.get(KEY), 0)
        assert.deepStrictEqual(metadata.get(KEY), { sha256: "a" })
      })
  )

  it.effect("heads an object's size and custom metadata", () =>
    Effect.gen(function* () {
      const { sizes, metadata, layer } = writing()
      sizes.set(KEY, 0)
      metadata.set(KEY, { sha256: "a", bytes: "9" })
      assert.deepStrictEqual(
        yield* onBucket(layer, (bucket) => bucket.head(KEY)),
        { size: 0, customMetadata: { sha256: "a", bytes: "9" } }
      )
      assert.isUndefined(
        yield* onBucket(layer, (bucket) => bucket.head("none"))
      )
    })
  )

  it.effect(
    "streams an object's bytes with its content type, size and custom metadata from the same read",
    () =>
      Effect.gen(function* () {
        const { layer } = writing()
        yield* onBucket(layer, (bucket) =>
          bucket.put(KEY, new Uint8Array(5), {
            contentType: "application/pdf",
            customMetadata: { a: "b" },
          })
        )
        const read = yield* onBucket(layer, (bucket) =>
          Effect.flatMap(bucket.getStream(KEY), (object) =>
            object === undefined
              ? Effect.succeed(undefined)
              : Effect.map(Stream.runCollect(object.body), (chunks) => ({
                  bytes: chunks.reduce((sum, chunk) => sum + chunk.length, 0),
                  contentType: object.contentType,
                  size: object.size,
                  customMetadata: object.customMetadata,
                }))
          )
        )
        assert.deepStrictEqual(read, {
          bytes: 5,
          contentType: "application/pdf",
          size: 5,
          customMetadata: { a: "b" },
        })
      })
  )
})
