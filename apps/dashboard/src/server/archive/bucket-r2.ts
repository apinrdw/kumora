// ArchiveBucket over an archive's R2 binding. Kept apart from bucket.ts, so
// code that only uses the bucket never loads it.
import { WorkerEnv, type WorkerEnvShape } from "@workspace/server"
import { Effect, Layer, Stream } from "effect"

import {
  ArchiveBucket,
  BLOBS_PREFIX,
  BucketError,
  checkListed,
  forEachPart,
  type ListedObject,
  type ListOptions,
  PUT_PART_BYTES,
  STAGING_PREFIX,
} from "./bucket.ts"
import { sha256Streaming } from "./sha256-stream.ts"

// The binding's members this layer uses. The admin pages' server functions
// provide this layer, so the tests' typecheck, which has no Workers types,
// reaches this module through the route tree: R2Bucket meets this shape under
// Workers types, and the binding's type checks against it without them.
interface R2Binding {
  readonly list: (options: {
    readonly prefix: string
    readonly cursor?: string
    readonly startAfter?: string
    readonly include: Array<"customMetadata">
  }) => Promise<{
    readonly objects: ReadonlyArray<{
      readonly key: string
      readonly size: number
      readonly uploaded: Date
      readonly customMetadata?: Record<string, string>
    }>
    readonly truncated: boolean
    readonly cursor?: string
  }>
  readonly head: (key: string) => Promise<{
    readonly size: number
    readonly customMetadata?: Record<string, string>
  } | null>
  readonly get: (key: string) => Promise<{
    readonly httpEtag: string
    readonly uploaded: Date
    readonly size: number
    readonly httpMetadata?: { readonly contentType?: string }
    readonly customMetadata?: Record<string, string>
    // The object's bytes as they stream out, at a length R2 knows.
    readonly body: ReadableStream
    readonly text: () => Promise<string>
    readonly arrayBuffer: () => Promise<ArrayBuffer>
  } | null>
  // Null when `onlyIf` doesn't hold.
  readonly put: (
    key: string,
    body: Uint8Array | string | ReadableStream,
    options: {
      readonly httpMetadata: { readonly contentType: string }
      readonly customMetadata: Record<string, string>
      readonly onlyIf?: Headers
    }
  ) => Promise<unknown>
  readonly delete: (key: string) => Promise<void>
  readonly createMultipartUpload: (
    key: string,
    options: {
      readonly httpMetadata: { readonly contentType: string }
      readonly customMetadata: Record<string, string>
    }
  ) => Promise<R2Upload>
}

interface R2UploadedPart {
  readonly partNumber: number
  readonly etag: string
}

interface R2Upload {
  readonly uploadPart: (
    partNumber: number,
    value: Uint8Array
  ) => Promise<R2UploadedPart>
  readonly complete: (parts: Array<R2UploadedPart>) => Promise<unknown>
  readonly abort: () => Promise<void>
}

// The archive bucket over the R2 binding `binding` picks from the Worker's
// env, such as `(env) => env.SHAREHOLDING_ARCHIVE_BUCKET`.
export const r2ArchiveBucket = (binding: (env: WorkerEnvShape) => R2Binding) =>
  Layer.effect(
    ArchiveBucket,
    Effect.gen(function* () {
      const bucket = binding(yield* WorkerEnv)
      const attempt = <A>(
        operation: string,
        key: string,
        run: () => PromiseLike<A>
      ) =>
        Effect.tryPromise({
          try: () => run(),
          catch: (cause) => new BucketError({ operation, key, cause }),
        })
      const list = Effect.fnUntraced(function* (
        prefix: string,
        { startAfter }: ListOptions = {}
      ) {
        const objects: Array<ListedObject> = []
        let cursor: string | undefined
        do {
          const page = yield* attempt("list", prefix, () =>
            bucket.list({
              prefix,
              cursor,
              ...(startAfter === undefined ? {} : { startAfter }),
              include: ["customMetadata"],
            })
          )
          for (const object of page.objects)
            objects.push({
              key: object.key,
              size: object.size,
              uploaded: object.uploaded,
              customMetadata: object.customMetadata ?? {},
            })
          yield* checkListed(prefix, objects.length)
          cursor = page.truncated ? page.cursor : undefined
        } while (cursor !== undefined)
        return objects
      })
      // The object at `key` read by `read`, or undefined when there is none.
      const readObject = <A>(
        key: string,
        read: (
          object: NonNullable<Awaited<ReturnType<R2Binding["get"]>>>
        ) => PromiseLike<A>
      ) =>
        attempt("get", key, () => bucket.get(key)).pipe(
          Effect.flatMap((object) =>
            object === null
              ? Effect.succeed(undefined)
              : attempt("get", key, () => read(object))
          )
        )
      // Writes `body` at `key` only while it holds no object: R2 checks
      // and writes in one step, and answers null when it holds one. Answers
      // whether it wrote.
      // Decision: a stored disclosure version or attachment is never fetched again
      // (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
      const putOnlyIfEmpty = (
        operation: string,
        key: string,
        body: Uint8Array | string | ReadableStream,
        metadata: {
          readonly httpMetadata: { readonly contentType: string }
          readonly customMetadata: Record<string, string>
        }
      ) =>
        attempt(operation, key, () =>
          bucket.put(key, body, {
            ...metadata,
            onlyIf: new Headers({ "if-none-match": "*" }),
          })
        ).pipe(Effect.map((put) => put !== null))
      return ArchiveBucket.of({
        list,
        exists: (key) =>
          attempt("head", key, () => bucket.head(key)).pipe(
            Effect.map((object) => object !== null)
          ),
        get: (key) =>
          readObject(key, (object) =>
            object.text().then((body) => ({
              body,
              uploaded: object.uploaded,
            }))
          ),
        getBytes: (key) =>
          readObject(key, (object) =>
            object.arrayBuffer().then((buffer) => new Uint8Array(buffer))
          ),
        put: (key, body, { contentType, customMetadata }) =>
          attempt("put", key, () =>
            bucket.put(key, body, {
              httpMetadata: { contentType },
              customMetadata: customMetadata ?? {},
            })
          ).pipe(Effect.asVoid),
        putIfAbsent: (key, body, { contentType, customMetadata }) =>
          putOnlyIfEmpty("put", key, body, {
            httpMetadata: { contentType },
            customMetadata: customMetadata ?? {},
          }),
        head: (key) =>
          attempt("head", key, () => bucket.head(key)).pipe(
            Effect.map((object) =>
              object === null
                ? undefined
                : {
                    size: object.size,
                    customMetadata: object.customMetadata ?? {},
                  }
            )
          ),
        getStream: (key) =>
          attempt("get", key, () => bucket.get(key)).pipe(
            Effect.map((object) =>
              object === null
                ? undefined
                : {
                    body: Stream.fromReadableStream<Uint8Array, BucketError>({
                      evaluate: () => object.body,
                      onError: (cause) =>
                        new BucketError({ operation: "get", key, cause }),
                    }),
                    contentType:
                      object.httpMetadata?.contentType ??
                      "application/octet-stream",
                    size: object.size,
                    customMetadata: object.customMetadata ?? {},
                  }
            )
          ),
        putBlob: (body, { contentType }) =>
          Effect.suspend(() => {
            const metadata = {
              httpMetadata: { contentType },
              customMetadata: {},
            }
            const hashed = sha256Streaming(body)
            const staging = `${STAGING_PREFIX}${crypto.randomUUID()}`
            // Started by the first full part; a body within one part is a
            // put.
            let upload: R2Upload | undefined
            // Whether R2 answered that it completed the upload.
            let completed = false
            const uploaded: Array<R2UploadedPart> = []
            const uploadPart = Effect.fnUntraced(function* (
              bytes: Uint8Array,
              partNumber: number
            ) {
              const started =
                upload ??
                (yield* attempt("createMultipartUpload", staging, () =>
                  bucket.createMultipartUpload(staging, metadata)
                ))
              upload = started
              uploaded.push(
                yield* attempt("uploadPart", staging, () =>
                  started.uploadPart(partNumber, bytes)
                )
              )
            })
            // The staged parts as one object, then that object put at `key`
            // only if it is empty.
            const copy = Effect.fnUntraced(function* (
              started: R2Upload,
              key: string
            ) {
              yield* attempt("completeMultipartUpload", staging, () =>
                started.complete([...uploaded])
              )
              completed = true
              const staged = yield* attempt("copy", key, () =>
                bucket.get(staging)
              )
              if (staged === null)
                return yield* new BucketError({
                  operation: "copy",
                  key,
                  cause: new Error(`No staged object at ${staging}`),
                })
              return yield* putOnlyIfEmpty("copy", key, staged.body, metadata)
            })
            // Whatever came of the upload, no part of it is left behind: its
            // object is deleted, and one R2 never answered it completed is
            // aborted first. R2 may have written that one's object too,
            // when completing it failed here or was cut off.
            const discard = Effect.suspend(() => {
              const started = upload
              if (started === undefined) return Effect.void
              const abort = completed
                ? Effect.void
                : attempt("abortMultipartUpload", staging, () =>
                    started.abort()
                  ).pipe(Effect.ignore)
              return abort.pipe(
                Effect.andThen(
                  attempt("delete", staging, () => bucket.delete(staging))
                ),
                Effect.ignore
              )
            })
            return Effect.gen(function* () {
              const { rest, size } = yield* forEachPart(
                hashed.body,
                PUT_PART_BYTES,
                uploadPart
              )
              const sha256 = yield* hashed.hex
              const key = `${BLOBS_PREFIX}${sha256}`
              // A refusal leaves the blob that was there: the same bytes.
              if (upload === undefined)
                yield* putOnlyIfEmpty("put", key, rest, metadata)
              else {
                if (rest.length > 0)
                  yield* uploadPart(rest, uploaded.length + 1)
                yield* copy(upload, key)
              }
              return { key, bytes: size, sha256 }
            }).pipe(Effect.ensuring(discard))
          }),
      })
    })
  )
