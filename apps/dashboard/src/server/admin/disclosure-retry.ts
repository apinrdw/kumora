// An admin's Try again on an unavailable attachment, on /admin/disclosures:
// it downloads the one file now and stores it, through the code a disclosure
// run uses (spec apinrdw/kumora#854, ticket #859).
import { Conflict } from "@workspace/server"
import { Effect, Schema } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"
import { MAX_KEY_LENGTH, MAX_PATH_LENGTH } from "@/server/disclosures/listing"
import { unavailableAttachmentRead } from "@/server/disclosures/disclosure-index"
import { lastDisclosureRun } from "@/server/disclosures/runs"
import {
  attemptFailed,
  storeAttachment,
} from "@/server/disclosures/store-attachment"
import { readPage } from "@/server/archive/page-read"
import { runError } from "@/server/archive/run"

import { authorizeArchive, importingAsConflict } from "./archive-access.ts"
import { DISCLOSURES_PATH, runInProgress } from "./disclosures.ts"
import { timePart } from "./part-timing.ts"

// The attachment an admin names: no longer than the archive keeps.
export const UnavailableAttachmentRef = Schema.Struct({
  disclosure: DisclosureKey.check(Schema.isMaxLength(MAX_KEY_LENGTH)),
  path: Schema.String.check(Schema.isMaxLength(MAX_PATH_LENGTH)),
})
export type UnavailableAttachmentRef = typeof UnavailableAttachmentRef.Type

// What a retry came to: stored, by this retry or by another writer at the
// same time, or the reason IDX's file couldn't be downloaded or the bucket
// refused it.
export type RetryOutcome =
  | { readonly stored: true }
  | { readonly stored: false; readonly reason: string }

// Tries `ref` once, refused while a run is in progress and unless the index
// holds it as unavailable, so nothing a client makes up is ever fetched. One
// ArchiveDb batch answers both: a run that starts after it never takes the
// file up. The bucket's refusal is recorded as a failed download is, as the
// file's last failure: the row is unavailable already, so it stays so since
// the first time, and no run waits to be told of a storage failure apart.
// Nothing keeps two retries of one file apart, or a retry from a run's step
// attempted again: storeAttachment stores the file once whoever calls it,
// and a retry that fails after another writer stored the file answers
// stored.
// Decision: an attachment whose failures span 7 days is unavailable
// (apps/dashboard/docs/adr/0139-an-attachment-failing-for-7-days-is-unavailable.md)
export const retryUnavailableAttachment = Effect.fn(
  "retryUnavailableAttachment"
)(function* (headers: Headers, ref: UnavailableAttachmentRef) {
  yield* authorizeArchive(
    headers,
    "admin.run-disclosure-archive",
    DISCLOSURES_PATH
  )
  const { lastRun, attachment } = yield* readPage(
    { lastRun: lastDisclosureRun, attachment: unavailableAttachmentRead(ref) },
    (part) => timePart("disclosure-retry", part)
  ).pipe(importingAsConflict)
  if (lastRun?.inProgress) return yield* runInProgress
  if (attachment === undefined)
    return yield* new Conflict({
      message: "This attachment is no longer unavailable.",
    })
  return yield* storeAttachment(attachment).pipe(
    Effect.catchTag("BucketError", ({ message }) =>
      Effect.flatMap(runError(message), (reason) =>
        attemptFailed(attachment, reason)
      )
    ),
    Effect.map((outcome): RetryOutcome =>
      outcome.stored
        ? { stored: true }
        : { stored: false, reason: outcome.message }
    )
  )
})
