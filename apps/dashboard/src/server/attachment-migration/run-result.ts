// An attachment migration run's result: written to its ArchiveDb row while
// it runs and when it ends, and returned as the Workflow instance's output.
import { DateTime, Effect, Schema, Struct } from "effect"

import { type Run, RunId, RunOutcome, type RunParams } from "../archive/run.ts"
import { DisclosureKey } from "../disclosures/key.ts"

// Only an admin starts one: it has no schedule.
export const AttachmentMigrationTrigger = Schema.Literals(["admin"])
export type AttachmentMigrationTrigger = typeof AttachmentMigrationTrigger.Type

// What `create` passes the Workflow (ATTACHMENT_MIGRATION in alchemy.run.ts).
export type AttachmentMigrationParams = RunParams<AttachmentMigrationTrigger>

// A stored attachment the run couldn't move; a later run tries it again.
const UnmovedFailure = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  // At most MAX_RUN_ERROR_LENGTH characters.
  message: Schema.String,
})
export type UnmovedFailure = typeof UnmovedFailure.Type

export const AttachmentMigrationResult = Schema.Struct({
  id: RunId,
  trigger: AttachmentMigrationTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // Stored attachments moved onto their blobs.
  attachmentsMoved: Schema.Number,
  // Those it couldn't move; any makes the run partial.
  attachmentsFailed: Schema.Number,
  // The first MAX_FAILURES_SHOWN of them.
  failures: Schema.Array(UnmovedFailure),
  // Whether it left attachments for the next run, past its budget.
  more: Schema.Boolean,
  // At most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
})
export type AttachmentMigrationResult = typeof AttachmentMigrationResult.Type

// A run as the run log shows it.
export const AttachmentMigrationSummary = AttachmentMigrationResult.mapFields(
  Struct.pick([
    "id",
    "trigger",
    "startedAt",
    "finishedAt",
    "outcome",
    "attachmentsMoved",
    "attachmentsFailed",
    "more",
    "error",
  ])
)
export type AttachmentMigrationSummary = typeof AttachmentMigrationSummary.Type

export const runningAttachmentMigrationResult = Effect.fnUntraced(function* (
  run: Run<AttachmentMigrationTrigger>
) {
  return AttachmentMigrationResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    attachmentsMoved: 0,
    attachmentsFailed: 0,
    failures: [],
    more: false,
    error: null,
  })
})
