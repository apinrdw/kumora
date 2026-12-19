// One attachment migration run (issue apinrdw/kumora#1088): `plan`, which
// opens the run's record, then for each page of attachments whose index row
// names no blob a `page:<n>` step, which reads ATTACHMENTS_PER_PAGE of them
// after the last page's end, and a `move:<n>.<k>` step per
// ATTACHMENTS_PER_STEP of that page, then `summary`. A page is read in a
// step of its own, so a `move:` step the runtime retries moves the same
// attachments as its first attempt, however many of them it moved. It
// reads the bucket and ArchiveDb alone, never IDX.
//
// For each attachment, in order: its blob, then its pointer in place of the
// copy, then its index row (moveToBlob in ../disclosures/attachment-file.ts).
// Cut off between any two, a later run takes the attachment up again, as its
// row still names no blob, and finds its copy or its pointer: no file is
// lost, and no pointer is without its blob. A row that waits is taken up
// too, as a step may have stored its file and failed to index it: a copy is
// moved and a pointer kept, and either is indexed stored; nothing at its
// key is what a waiting row usually has, and passes.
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
  markAttachmentStored,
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

// Attachments one `move:` step moves, MOVE_CONCURRENCY at a time, so 4 in
// turn. The slowest healthy one is a ~300 MB copy (the most a download may
// take in its 5 minutes): its get, a multipart upload's start, ~36 parts and
// end, the staged object's get, its copy and delete, the pointer's put and
// one ArchiveDb batch, ~45 calls in turn, ~90 s at STORE_SLOWEST_ANSWER
// (2 s) each. 4 in turn take ~6 minutes of a step's 10, leaving ~4 for the
// ~1.2 GB each such move reads and writes inside R2; as calls usually
// answer, the archive's ~270 KB average file takes ~1 s. At most ~720 calls
// a step, against a Worker's 10,000 subrequests and 1,000 D1 queries.
// MOVE_CONCURRENCY bodies held at once, PUT_PART_BYTES (8 MiB) each, take
// 32 MB of a Worker's 128.
const ATTACHMENTS_PER_STEP = 16
const MOVE_CONCURRENCY = 4

// Attachments one `page:` step reads: 12 `move:` steps' worth. Each takes
// at most its key, path and object key (MAX_KEY_LENGTH, MAX_PATH_LENGTH, and
// the key they make) and JSON's names, ~1,300 bytes, ~250 KB of a step
// result's 1 MiB. A `move:` step's failures take ~1,700 bytes each with
// their message (MAX_RUN_ERROR_LENGTH), ~27 KB.
export const ATTACHMENTS_PER_PAGE = 12 * ATTACHMENTS_PER_STEP

// Pages one run takes: 13 steps each, 7,802 steps a run with `plan` and
// `summary`, against a Workflow's default 10,000, and 115,200 attachments,
// so the ~600k stored before pointers take ~6 runs.
const PAGES_PER_RUN = 600

// Failures a run's record keeps, of those it counts.
const MAX_FAILURES_SHOWN = 100

// What a `move:` step did: the attachments it moved or indexed, and those
// it couldn't. One that waits with nothing at its key is neither.
interface StepMoved {
  readonly moved: number
  readonly failures: ReadonlyArray<UnmovedFailure>
}

const NO_OBJECT = "The bucket has no object at its key"

// Moves one attachment; a bucket's refusal, or no object at a stored one's
// key, is its failure, returned, and the next run tries it again. Only
// ArchiveDb failing fails its step.
const moveOne = Effect.fnUntraced(function* (attachment: UnmovedAttachment) {
  const failure = (message: string) =>
    Effect.map(runError(message), (cut): UnmovedFailure => ({
      disclosure: attachment.disclosure,
      path: attachment.path,
      message: cut,
    }))
  const moved = yield* moveToBlob(attachment.objectKey).pipe(
    Effect.catchTag("BucketError", (error) =>
      Effect.flatMap(refusalOf(error), failure)
    )
  )
  if (moved !== undefined && "message" in moved) return moved
  if (attachment.storedAt === null) {
    if (moved === undefined) return "passed" as const
    yield* markAttachmentStored(
      attachment,
      DateTime.formatIso(yield* DateTime.now),
      moved.file
    )
    return "moved" as const
  }
  if (moved === undefined) return yield* failure(NO_OBJECT)
  yield* markAttachmentMoved(attachment, moved.file)
  return "moved" as const
})

const moveStep = Effect.fnUntraced(function* (
  attachments: ReadonlyArray<UnmovedAttachment>
) {
  const moved = yield* Effect.forEach(attachments, moveOne, {
    concurrency: MOVE_CONCURRENCY,
  })
  return {
    moved: moved.filter((each) => each === "moved").length,
    failures: moved.filter((each) => typeof each === "object"),
  } satisfies StepMoved
})

// What the run's steps did so far: counts, and the first MAX_FAILURES_SHOWN
// failures, so it holds no more however many fail.
interface Tally {
  readonly moved: number
  readonly failed: number
  readonly failures: ReadonlyArray<UnmovedFailure>
}

const tallied = ({ moved, failed, failures }: Tally, step: StepMoved) =>
  Effect.succeed({
    moved: moved + step.moved,
    failed: failed + step.failures.length,
    failures: [...failures, ...step.failures].slice(0, MAX_FAILURES_SHOWN),
  } satisfies Tally)

const finishedResult = Effect.fnUntraced(function* (run: MigrationRun) {
  return {
    ...(yield* runningAttachmentMigrationResult(run)),
    finishedAt: DateTime.formatIso(yield* DateTime.now),
  }
})

const summary = Effect.fnUntraced(function* (
  run: MigrationRun,
  tally: Tally,
  more: boolean,
  error: string | null
) {
  const result = AttachmentMigrationResult.make({
    ...(yield* finishedResult(run)),
    outcome:
      tally.failed === 0 && !more && error === null ? "complete" : "partial",
    attachmentsMoved: tally.moved,
    attachmentsFailed: tally.failed,
    failures: tally.failures,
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

// Ends complete once no row names anything but a blob, but those that wait
// with nothing at their key, and partial while more waits past its budget,
// an attachment failed, or a step failed whole, after which it stops: the
// next run starts again from the first.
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
    let tally: Tally = { moved: 0, failed: 0, failures: [] }
    let after: Pick<UnmovedAttachment, "disclosure" | "path"> | undefined
    let more = true
    let error: string | null = null
    for (let n = 1; n <= PAGES_PER_RUN && more && error === null; n++) {
      const page = yield* Effect.result(
        steps.do(`page:${n}`, unmovedAttachments(after, ATTACHMENTS_PER_PAGE))
      )
      if (Result.isFailure(page)) {
        error = page.failure.message
        break
      }
      const attachments = page.success
      for (
        let start = 0;
        start < attachments.length && error === null;
        start += ATTACHMENTS_PER_STEP
      ) {
        const step = yield* Effect.result(
          steps.do(
            `move:${n}.${start / ATTACHMENTS_PER_STEP + 1}`,
            moveStep(attachments.slice(start, start + ATTACHMENTS_PER_STEP))
          )
        )
        if (Result.isFailure(step)) error = step.failure.message
        else tally = yield* tallied(tally, step.success)
      }
      after = attachments.at(-1)
      more = attachments.length === ATTACHMENTS_PER_PAGE
    }
    return yield* steps.do(
      "summary",
      summary(run, tally, more || error !== null, error)
    )
  }
)
