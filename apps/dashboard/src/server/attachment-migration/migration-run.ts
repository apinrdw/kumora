// One attachment migration run (issue apinrdw/kumora#1088): `plan`, which
// opens the run's record, one `move:<n>` step per ATTACHMENTS_PER_STEP
// stored attachments still indexed at a whole copy, then `summary`. Each step
// reads its own page of the index after the last one's end, so no list is
// carried between steps; a step's result is its counts, its failures and
// where it ended. It reads the bucket and ArchiveDb alone, never IDX.
//
// For each attachment, in order: its blob, then its pointer in place of the
// copy, then its index row (moveToBlob in ../disclosures/attachment-file.ts).
// Cut off between any two, a later run takes the attachment up again, as its
// row still names no blob, and finds its copy or its pointer: no file is
// lost, and no pointer is without its blob.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { DateTime, Effect, Result } from "effect"

import type { ArchiveDb } from "../archive/archive-db.ts"
import type { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import { type Run, runError } from "../archive/run.ts"
import { moveToBlob } from "../disclosures/attachment-file.ts"
import {
  markAttachmentMoved,
  type UnmovedAttachment,
  unmovedAttachments,
} from "../disclosures/disclosure-index.ts"
import { refusalOf } from "../disclosures/store-attachment.ts"
import {
  AttachmentMigrationResult,
  type AttachmentMigrationTrigger,
  runningAttachmentMigrationResult,
  type UnmovedFailure,
} from "./run-result.ts"
import { writeAttachmentMigrationRun } from "./runs.ts"

type MigrationRun = Run<AttachmentMigrationTrigger>

type StepServices = ArchiveBucket | ArchiveDb

// Attachments one `move:` step moves, MOVE_CONCURRENCY at a time. Each is a
// head, a get and two puts to the bucket and one ArchiveDb batch, one over
// 8 MiB ~45 calls more (its parts, at most ~40 for the ~300 MB a download
// may take): ~2,500 calls at most, against a Worker's 10,000 subrequests and
// 1,000 D1 queries. At STORE_SLOWEST_ANSWER (2 s) a call, 4 calls in turn
// each, it takes ~2 minutes of a step's 10, ~10 s as calls usually answer
// for the archive's ~270 KB average file. MOVE_CONCURRENCY bodies held at
// once, PUT_PART_BYTES (8 MiB) each, take 32 MB of a Worker's 128.
export const ATTACHMENTS_PER_STEP = 50
const MOVE_CONCURRENCY = 4

// A failure takes at most its key, path and message (MAX_KEY_LENGTH,
// MAX_PATH_LENGTH, MAX_RUN_ERROR_LENGTH) and JSON's quotes and names, ~1,700
// bytes, in a step's result: ATTACHMENTS_PER_STEP of them ~85 KB of a step
// result's 1 MiB.

// `move:` steps one run takes: 2,002 steps a run with `plan` and `summary`,
// against a Workflow's default 10,000, and 100,000 attachments, so the
// ~600k stored before pointers take ~6 runs, each ~6 hours at ~10 s a step.
const MOVE_STEPS_PER_RUN = 2_000

// Failures a run's record keeps, of those it counts.
const MAX_FAILURES_SHOWN = 100

// Where a step's page ended: the next starts after it.
type PageEnd = Pick<UnmovedAttachment, "disclosure" | "path">

// What a `move:` step did.
interface StepMoved {
  readonly moved: number
  readonly failures: ReadonlyArray<UnmovedFailure>
  // Undefined when the step's page was the index's last.
  readonly end: PageEnd | undefined
}

const NO_OBJECT = "The bucket has no object at its key"

// Moves one attachment; a bucket's refusal, or no object at its key, is its
// failure, recorded and returned, and the next run tries it again. Only
// ArchiveDb failing fails its step.
const moveOne = Effect.fnUntraced(function* (attachment: UnmovedAttachment) {
  const failure = (message: string) =>
    Effect.map(runError(message), (cut): UnmovedFailure => ({
      disclosure: attachment.disclosure,
      path: attachment.path,
      message: cut,
    }))
  const file = yield* moveToBlob(attachment.objectKey).pipe(
    Effect.catchTag("BucketError", (error) =>
      Effect.flatMap(refusalOf(error), failure)
    )
  )
  if (file === undefined) return yield* failure(NO_OBJECT)
  if ("message" in file) return file
  yield* markAttachmentMoved(attachment, file)
  return "moved" as const
})

const moveStep = Effect.fnUntraced(function* (after: PageEnd | undefined) {
  const page = yield* unmovedAttachments(after, ATTACHMENTS_PER_STEP)
  const moved = yield* Effect.forEach(page, moveOne, {
    concurrency: MOVE_CONCURRENCY,
  })
  const last = page.at(-1)
  return {
    moved: moved.filter((each) => each === "moved").length,
    failures: moved.filter((each) => each !== "moved"),
    end:
      last === undefined || page.length < ATTACHMENTS_PER_STEP
        ? undefined
        : { disclosure: last.disclosure, path: last.path },
  } satisfies StepMoved
})

const finishedResult = Effect.fnUntraced(function* (run: MigrationRun) {
  return {
    ...(yield* runningAttachmentMigrationResult(run)),
    finishedAt: DateTime.formatIso(yield* DateTime.now),
  }
})

const summary = Effect.fnUntraced(function* (
  run: MigrationRun,
  steps: ReadonlyArray<StepMoved>,
  more: boolean,
  error: string | null
) {
  const failures = steps.flatMap((step) => step.failures)
  const result = AttachmentMigrationResult.make({
    ...(yield* finishedResult(run)),
    outcome:
      failures.length === 0 && !more && error === null ? "complete" : "partial",
    attachmentsMoved: steps.reduce((sum, { moved }) => sum + moved, 0),
    attachmentsFailed: failures.length,
    failures: failures.slice(0, MAX_FAILURES_SHOWN),
    more,
    error: error === null ? null : yield* runError(error),
  })
  yield* writeAttachmentMigrationRun(result)
  return result
})

const recordFailure = Effect.fnUntraced(function* (
  run: MigrationRun,
  error: string
) {
  yield* writeAttachmentMigrationRun(
    AttachmentMigrationResult.make({
      ...(yield* finishedResult(run)),
      outcome: "failed",
      error: yield* runError(error),
    })
  )
})

// Ends complete once nothing is left, and partial while more waits past its
// budget, an attachment failed, or a step failed whole, after which it stops:
// where that step's page ended is unknown, and the next run starts again.
export const attachmentMigrationRun = Effect.fn("Attachment migration run")(
  function* (
    steps: WorkflowSteps<StepServices>,
    run: MigrationRun
  ): Effect.fn.Return<AttachmentMigrationResult, StepFailed> {
    yield* failingRun(
      steps,
      steps.do(
        "plan",
        // A step's result is JSON, so it has one.
        runningAttachmentMigrationResult(run).pipe(
          Effect.flatMap(writeAttachmentMigrationRun),
          Effect.as(null)
        )
      ),
      (message) => recordFailure(run, message)
    )
    const moved: Array<StepMoved> = []
    let after: PageEnd | undefined
    let error: string | null = null
    for (let n = 1; n <= MOVE_STEPS_PER_RUN; n++) {
      const step = yield* Effect.result(steps.do(`move:${n}`, moveStep(after)))
      if (Result.isFailure(step)) {
        error = step.failure.message
        break
      }
      moved.push(step.success)
      after = step.success.end
      if (after === undefined) break
    }
    return yield* steps.do(
      "summary",
      summary(run, moved, after !== undefined || error !== null, error)
    )
  }
)
