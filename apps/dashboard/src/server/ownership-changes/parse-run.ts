// One ownership-change parse run (spec apinrdw/kumora#1099): `plan`, which
// opens the run's record, a `plan:<month>` step a month, which list the
// disclosure archive's ownership changes this parser version hasn't read,
// newest first, one `read:<n>` step per ownership change, then `summary`.
// Each is sent to Grok, its main file first and its other files while none
// holds figures, and its answer checked by the plain rules (answer.ts).
// xAI down, slow or refusing leaves it for the next run, the run partial.
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import type { WibDate } from "@workspace/relay"
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { DateTime, Effect, Option, Result } from "effect"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import { sha256Hex } from "../archive/hash.ts"
import { type Run, runError } from "../archive/run.ts"
import { heldFile } from "../disclosures/attachment-file.ts"
import {
  type OwnershipChange,
  ownershipChanges,
  REPORTS_A_PAGE,
  storedAttachmentsOf,
} from "../disclosures/disclosure-index.ts"
import { planByMonth } from "../disclosures/plan-months.ts"
import { FIRST_DISCLOSURE_DAY } from "../disclosures/disclosure-day.ts"
import { publishedAt } from "../disclosures/key.ts"
import type { HoldingsDb } from "../holdings/db.ts"
import { answerOf, checked, hasFigures } from "./answer.ts"
import {
  type OwnershipChangeFailure,
  OwnershipChangeResult,
  type OwnershipChangeTrigger,
  runningOwnershipChangeResult,
} from "./run-result.ts"
import { writeOwnershipChangeRun } from "./runs.ts"
import { DAILY_SPEND_CAP_TICKS, recordSpend, spentToday } from "./spend.ts"
import { readChanges, storeChange, storeFailed } from "./store.ts"
import { Xai } from "./xai.ts"

type ParseRun = Run<OwnershipChangeTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HoldingsDb | Xai

// Ownership changes one run reads, newest first; the rest wait for the next.
// A usual day brings ~12, and history ~10,500: at ~$0.0075 each, a run
// spends at most ~$3, and history takes about four weeks of daily runs.
export const MAX_CHANGES_PER_RUN = 400

// Files of one ownership change sent to Grok at most: its main file and two
// more, as a company's cover letter, its form and a scan of it.
const MAX_FILES_READ = 3

// The largest file sent: the probe's largest was ~2.8 MB, a scan.
const MAX_FILE_BYTES = 10 * 1024 * 1024

// A `read:` step's own limit: three files of an upload and an answer each,
// at their timeouts (xai.ts), take at most nine minutes.
const READ_STEP_TIMEOUT = "15 minutes"

// Failures and waits a run's record keeps, of those it counts.
const MAX_FAILURES_SHOWN = 100

// The newest of the month's ownership changes not read yet, newest first:
// one more than a run reads at most.
const waitingOf = Effect.fnUntraced(function* (
  from: WibDate,
  through: WibDate
) {
  let waiting: Array<OwnershipChange> = []
  let page = yield* ownershipChanges(from, through)
  while (page.length > 0) {
    const read = yield* readChanges(page.map(({ disclosure }) => disclosure))
    waiting = [
      ...waiting,
      ...page.filter(({ disclosure }) => !read.has(disclosure)),
    ]
      .sort((a, b) => (a.disclosure < b.disclosure ? 1 : -1))
      .slice(0, MAX_CHANGES_PER_RUN + 1)
    page =
      page.length < REPORTS_A_PAGE
        ? []
        : yield* ownershipChanges(from, through, page.at(-1)?.disclosure)
  }
  return waiting
})

// The ownership changes to read, newest first, and whether more wait, a
// month a step back to IDX's first disclosure day.
const plan = Effect.fnUntraced(function* (
  steps: WorkflowSteps<StepServices>,
  run: ParseRun
) {
  yield* steps.do(
    "plan",
    runningOwnershipChangeResult(run).pipe(
      Effect.flatMap(writeOwnershipChangeRun),
      Effect.as(null)
    )
  )
  const { waiting, more } = yield* planByMonth(
    steps,
    run.startedAt,
    FIRST_DISCLOSURE_DAY,
    MAX_CHANGES_PER_RUN,
    waitingOf
  )
  return { changes: waiting, more }
})

// What a `read:` step did with its ownership change.
type StepRead =
  | {
      readonly outcome: "parsed"
      readonly addsUp: boolean
      readonly costTicks: number
    }
  | {
      readonly outcome: "failed" | "waiting"
      readonly failure: OwnershipChangeFailure
      readonly costTicks: number
    }
  // Not sent: the day's spend had reached the cap.
  | { readonly outcome: "over-cap"; readonly costTicks: 0 }

const OVER_CAP = { outcome: "over-cap", costTicks: 0 } as const

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

// The bytes of a stored file, undefined when it is too big to send or gone.
const bytesOf = Effect.fnUntraced(function* (objectKey: string) {
  const file = yield* heldFile(objectKey)
  if (file === undefined || file.bytes > MAX_FILE_BYTES) return undefined
  const bytes = yield* (yield* ArchiveBucket).getBytes(file.objectKey)
  return bytes === undefined ? undefined : new Uint8Array(bytes)
})

// Reads `change` and stores what it holds, unless the day's spend has
// reached the cap. Only xAI being unavailable or a store that can't be
// reached fails it.
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const readChange = Effect.fnUntraced(function* (change: OwnershipChange) {
  // Checked before each change, not each file: the day ends at most one
  // change's three files past the cap, ~$0.02.
  if ((yield* spentToday) >= DAILY_SPEND_CAP_TICKS) return OVER_CAP
  const xai = yield* Xai
  const now = DateTime.formatIso(yield* DateTime.now)
  const files = (yield* storedAttachmentsOf([change.disclosure])).slice(
    0,
    MAX_FILES_READ
  )
  let costTicks = 0
  const failed = (message: string) =>
    storeFailed(change, message, costTicks, now).pipe(
      Effect.as({
        outcome: "failed" as const,
        failure: {
          disclosure: change.disclosure,
          stockCode: change.stockCode,
          message,
        },
        costTicks,
      } satisfies StepRead)
    )
  for (const { path, objectKey } of files) {
    const bytes = yield* bytesOf(objectKey)
    if (bytes === undefined) continue
    const answer = yield* xai.read({ name: fileName(path), bytes })
    yield* recordSpend(change.disclosure, path, answer.costTicks)
    costTicks += answer.costTicks
    const reports = yield* answerOf(answer.text)
    if (Option.isNone(reports))
      return yield* failed(
        `Grok's answer for ${fileName(path)} isn't the schema's`
      )
    if (!hasFigures(reports.value.reports)) continue
    const published = yield* publishedAt(change.disclosure)
    if (Option.isNone(published))
      return yield* failed("The disclosure key has no publish time")
    const rows = yield* checked(reports.value.reports, change.day)
    yield* storeChange(
      {
        change,
        publishedAt: published.value,
        path,
        sha256: yield* sha256Hex(bytes),
        reports: rows,
        costTicks,
      },
      now
    )
    return {
      outcome: "parsed",
      addsUp: rows.every(({ addsUp }) => addsUp),
      costTicks,
    } satisfies StepRead
  }
  return yield* failed(
    files.length === 0
      ? "The disclosure archive has no file of it"
      : "Grok found no figures in its files"
  )
})

const waitingRead = (
  change: OwnershipChange,
  message: string
): Effect.Effect<StepRead> =>
  Effect.map(runError(message), (cut) => ({
    outcome: "waiting",
    failure: {
      disclosure: change.disclosure,
      stockCode: change.stockCode,
      message: cut,
    },
    costTicks: 0,
  }))

const finishedResult = Effect.fnUntraced(function* (run: ParseRun) {
  return {
    ...(yield* runningOwnershipChangeResult(run)),
    finishedAt: DateTime.formatIso(yield* DateTime.now),
  }
})

const summary = Effect.fnUntraced(function* (
  run: ParseRun,
  reads: ReadonlyArray<StepRead>,
  more: boolean
) {
  const count = (outcome: StepRead["outcome"]) =>
    reads.filter((read) => read.outcome === outcome).length
  const failures = reads.flatMap((read) =>
    read.outcome === "failed" || read.outcome === "waiting"
      ? [read.failure]
      : []
  )
  const overCap = count("over-cap")
  const result = OwnershipChangeResult.make({
    ...(yield* finishedResult(run)),
    outcome: failures.length === 0 && overCap === 0 ? "complete" : "partial",
    changesParsed: count("parsed"),
    changesNotAddingUp: reads.filter(
      (read) => read.outcome === "parsed" && !read.addsUp
    ).length,
    changesFailed: count("failed"),
    changesWaiting: count("waiting"),
    changesOverCap: overCap,
    waitingError:
      reads
        .flatMap((read) =>
          read.outcome === "waiting" ? [read.failure.message] : []
        )
        .at(-1) ?? null,
    failures: failures.slice(0, MAX_FAILURES_SHOWN),
    costTicks: reads.reduce((sum, { costTicks }) => sum + costTicks, 0),
    more,
  })
  yield* writeOwnershipChangeRun(result)
  return result
})

const recordFailure = Effect.fnUntraced(function* (
  run: ParseRun,
  error: string
) {
  yield* writeOwnershipChangeRun(
    OwnershipChangeResult.make({
      ...(yield* finishedResult(run)),
      outcome: "failed",
      error: yield* runError(error),
    })
  )
})

export const ownershipChangeRun = Effect.fn("Ownership-change parse run")(
  function* (
    steps: WorkflowSteps<StepServices>,
    run: ParseRun
  ): Effect.fn.Return<OwnershipChangeResult, StepFailed> {
    const { changes, more } = yield* failingRun(
      steps,
      plan(steps, run),
      (message) => recordFailure(run, message)
    )
    const reads: Array<StepRead> = []
    for (const [index, change] of changes.entries()) {
      // Past the cap, the rest of the run's changes wait for the next day.
      if (reads.at(-1)?.outcome === "over-cap") {
        reads.push(OVER_CAP)
        continue
      }
      const step = yield* Effect.result(
        steps.do(
          `read:${index + 1}`,
          readChange(change).pipe(
            Effect.catchTag("XaiUnavailable", ({ message }) =>
              waitingRead(change, message)
            )
          ),
          { timeout: READ_STEP_TIMEOUT }
        )
      )
      reads.push(
        Result.isSuccess(step)
          ? step.success
          : yield* waitingRead(change, step.failure.message)
      )
    }
    return yield* steps.do("summary", summary(run, reads, more))
  }
)
