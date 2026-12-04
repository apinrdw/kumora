import { assert, describe, it } from "@effect/vitest"
import { WorkerEnv } from "@workspace/server"
import { Effect, Layer, Result, Stream } from "effect"

import {
  ArchiveBucket,
  MAX_LISTED_OBJECTS,
  PUT_PART_BYTES,
} from "@/server/archive/bucket"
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

// An R2 binding that holds what putStreamIfAbsent writes: `sizes` is each
// object's bytes by key, `writes` logs the calls in order and `parts` each
// part's size. A put is refused, with null, when it asks for an empty key
// (`if-none-match: *`) and the key holds an object, as R2 refuses it.
// `failCopy` fails a put of a staged body, once set, and `loseComplete` the
// completing of an upload R2 did complete, as when its answer is lost. A
// staging key is logged as `staging/*`, since each upload makes up its own.
const STAGING = /^staging\/[^/]+$/

const writing = () => {
  const sizes = new Map<string, number>()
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
        return size === undefined ? null : { size }
      }),
    get: (key: string) =>
      call(() => {
        const size = sizes.get(key)
        if (size === undefined) return null
        const body = {}
        bodies.set(body, size)
        writes.push(`get ${named(key)}`)
        return { body }
      }),
    put: (
      key: string,
      body: Uint8Array | object,
      { onlyIf }: { onlyIf?: Headers }
    ) => {
      const copied = body instanceof Uint8Array ? undefined : bodies.get(body)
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
  return { sizes, writes, parts, staged, state, layer }
}

const MIB = 2 ** 20

// `size` bytes in chunks of 1 MiB, as a download streams in.
const bodyOf = (size: number) =>
  Stream.fromIterable(
    Array.from(
      { length: Math.ceil(size / MIB) },
      (_, index) => new Uint8Array(Math.min(MIB, size - index * MIB))
    )
  )

const KEY = "files/x.pdf"

const putStreamIfAbsent = <E>(body: Stream.Stream<Uint8Array, E>) =>
  Effect.flatMap(ArchiveBucket, (bucket) =>
    bucket.putStreamIfAbsent(KEY, body, { contentType: "application/pdf" })
  )

// A body of three parts, the last shorter.
const LONG = 2 * PUT_PART_BYTES + 3 * MIB

describe("the R2 archive bucket's streamed put", () => {
  it.effect(
    "writes a body within one part as one put, which R2 takes only for an empty key",
    () =>
      Effect.gen(function* () {
        const { writes, layer } = writing()
        const size = yield* putStreamIfAbsent(bodyOf(PUT_PART_BYTES)).pipe(
          Effect.provide(layer)
        )
        assert.strictEqual(size, PUT_PART_BYTES)
        assert.deepStrictEqual(writes, [`put ${KEY} ${PUT_PART_BYTES} once`])
      })
  )

  it.effect(
    "leaves the object its key holds, and answers that object's size",
    () =>
      Effect.gen(function* () {
        const { sizes, layer } = writing()
        sizes.set(KEY, 7)
        const size = yield* putStreamIfAbsent(bodyOf(MIB)).pipe(
          Effect.provide(layer)
        )
        assert.strictEqual(size, 7)
        assert.strictEqual(sizes.get(KEY), 7)
      })
  )

  it.effect(
    "uploads a longer body in parts of one size to a staging key, copies it to an empty key in one put, and deletes the staged body",
    () =>
      Effect.gen(function* () {
        const { sizes, writes, parts, staged, layer } = writing()
        assert.strictEqual(
          yield* putStreamIfAbsent(bodyOf(LONG)).pipe(Effect.provide(layer)),
          LONG
        )
        assert.deepStrictEqual(writes, [
          "create staging/*",
          "complete 1,2,3",
          "get staging/*",
          `put ${KEY} ${LONG} once copied`,
          "delete staging/*",
        ])
        assert.deepStrictEqual(parts, [PUT_PART_BYTES, PUT_PART_BYTES, 3 * MIB])
        assert.strictEqual(staged.size, 1, "one staging key")
        assert.deepStrictEqual([...sizes], [[KEY, LONG]])
      })
  )

  it.effect("stages each longer body at a key of its own", () =>
    Effect.gen(function* () {
      const { staged, layer } = writing()
      yield* putStreamIfAbsent(bodyOf(LONG)).pipe(Effect.provide(layer))
      yield* putStreamIfAbsent(bodyOf(LONG)).pipe(Effect.provide(layer))
      assert.strictEqual(staged.size, 2)
    })
  )

  it.effect(
    "leaves the object its key holds when the body is a longer one, and answers that object's size",
    () =>
      Effect.gen(function* () {
        const { sizes, layer } = writing()
        sizes.set(KEY, 7)
        const size = yield* putStreamIfAbsent(bodyOf(LONG)).pipe(
          Effect.provide(layer)
        )
        assert.strictEqual(size, 7)
        assert.deepStrictEqual([...sizes], [[KEY, 7]])
      })
  )

  it.effect("aborts the upload when the body fails partway", () =>
    Effect.gen(function* () {
      const { sizes, writes, layer } = writing()
      const failed = yield* Effect.flip(
        putStreamIfAbsent(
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
          putStreamIfAbsent(bodyOf(LONG)).pipe(Effect.provide(layer))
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
        putStreamIfAbsent(bodyOf(LONG)).pipe(Effect.provide(layer))
      )
      assert.strictEqual(failed._tag, "BucketError")
      assert.deepStrictEqual([...sizes], [])
    })
  )
})
