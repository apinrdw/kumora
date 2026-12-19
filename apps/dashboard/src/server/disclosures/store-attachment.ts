// Storing one attachment: what a disclosure run's `files:` steps
// (archive-run.ts) and an admin's retry of an unavailable attachment
// (../admin/disclosure-retry.ts) both do.
import { DateTime, Effect } from "effect"
import { HttpClient, type HttpClientError } from "effect/http"

import { ArchiveBucket, type BucketError } from "../archive/bucket.ts"
import { runError } from "../archive/run.ts"
import {
  isAttachmentStored,
  markAttachmentFailed,
  markAttachmentStored,
  type WaitingAttachment,
} from "./disclosure-index.ts"
import { attachmentKey, attachmentUrl } from "./key.ts"

// How long one attachment's download may take, from its request until its
// body has streamed into the bucket: ~300 MB at 1 MB/s, against IDX's average ~220 KB (spec
// apinrdw/kumora#715). One that takes longer fails as a download does. Its
// size alone never does: the body streams in, PUT_PART_BYTES at a time
// (../archive/bucket.ts), so a download holds one part.
export const DOWNLOAD_TIMEOUT = "5 minutes"

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)

// Why an attachment couldn't be downloaded, and IDX's status when it
// answered.
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
const downloadFailure = Effect.fnUntraced(function* (
  error: HttpClientError.HttpClientError
) {
  if (error.reason._tag !== "StatusCodeError")
    return {
      message: yield* runError(`IDX couldn't be read: ${error.reason.message}`),
      status: null,
    }
  const { status } = error.reason.response
  return { message: yield* runError(`IDX answered ${status}`), status }
})

// A store's failure as the index and a run's record keep it.
export const storeFailure = (call: string, cause: unknown) =>
  runError(
    `${call} failed: ${cause instanceof Error ? cause.message : String(cause)}`
  )

// How the bucket refused a file.
export const refusalOf = ({ operation, cause }: BucketError) =>
  storeFailure(`The bucket's ${operation}`, cause)

// What a `files:` step, or an admin's retry (../admin/disclosure-retry.ts), did
// with one attachment.
export type FileOutcome =
  | { readonly stored: true }
  | {
      readonly stored: false
      readonly attachment: WaitingAttachment
      readonly message: string
    }

const STORED: FileOutcome = { stored: true }

// Records the attachment stored, as the object of `bytes` its key holds.
const indexStored = Effect.fnUntraced(function* (
  attachment: WaitingAttachment,
  bytes: number
) {
  yield* markAttachmentStored(attachment, yield* nowIso, bytes)
  return STORED
})

// What an attempt that failed with `message` comes to: the failure,
// recorded on the attachment with IDX's `status` when it answered, or stored
// when another writer stored the file meanwhile, which the index answers as
// it records. So a failure is never recorded on a stored file, and no caller
// is told a stored file isn't.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
export const attemptFailed = Effect.fnUntraced(function* (
  attachment: WaitingAttachment,
  message: string,
  status: number | null = null
) {
  const stored = yield* markAttachmentFailed(
    attachment,
    yield* nowIso,
    message,
    status
  )
  const outcome: FileOutcome = stored
    ? STORED
    : { stored: false, attachment, message }
  return outcome
})

// Downloads one attachment from www.idx.id and streams it into the bucket,
// unless the index says it is stored, or the bucket holds it: an attempt
// that wrote the object and failed to index it left the attachment stored,
// so a retry indexes the object as it is, and IDX isn't asked again. Any
// number of callers may store one attachment at once, a run's step beside
// an admin's retry or two retries: the bucket takes the first object and
// refuses the rest (putStreamIfAbsent), the index keeps the first record,
// and each caller answers by what they hold. A download that fails, or
// outlasts DOWNLOAD_TIMEOUT, is recorded in the index: a waiting attachment
// waits on, an unavailable one stays so. A store that fails fails the
// caller: a run's step, which records the refusal apart and which the
// runtime retries, or the admin's retry, which records it as the last
// failure.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
export const storeAttachment = Effect.fnUntraced(function* (
  attachment: WaitingAttachment
) {
  if (yield* isAttachmentStored(attachment)) return STORED
  const bucket = yield* ArchiveBucket
  const key = yield* attachmentKey(attachment.disclosure, attachment.path)
  const held = yield* bucket.size(key)
  if (held !== undefined) return yield* indexStored(attachment, held)
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  const stored = yield* client.get(yield* attachmentUrl(attachment.path)).pipe(
    Effect.flatMap((response) =>
      bucket.putStreamIfAbsent(key, response.stream, {
        contentType:
          response.headers["content-type"] ?? "application/octet-stream",
      })
    ),
    Effect.map((bytes) => ({ bytes, message: undefined, status: null })),
    Effect.catchTag("HttpClientError", (error) =>
      Effect.map(downloadFailure(error), (failure) => ({
        bytes: 0,
        ...failure,
      }))
    ),
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () =>
        Effect.succeed({
          bytes: 0,
          message: `IDX's file didn't download in ${DOWNLOAD_TIMEOUT}`,
          status: null,
        }),
    })
  )
  return stored.message === undefined
    ? yield* indexStored(attachment, stored.bytes)
    : yield* attemptFailed(attachment, stored.message, stored.status)
})
