// One ownership-change parse run (spec apinrdw/kumora#1099): `plan`, which
// opens the run's record, a `plan:<month>` step a month, which list the
// disclosure archive's ownership changes this parser version hasn't read,
// newest first, one `read:<n>` step per ownership change, then `summary`.
// Each is read from our PDF reader's text, its main file first and its other
// files while none holds figures: by the forms' rules (forms.ts), or by
// Workers AI when they can't, and the answer checked by the plain rules
// (answer.ts). A file with no text, a scan, isn't read. Workers AI down,
// slow or refusing leaves it for the next run, the run partial.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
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
import { type Run, type RunId, runError } from "../archive/run.ts"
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
import { MAX_PDF_BYTES } from "../holdings/pdf.ts"
import { answerOf, checked, hasFigures } from "./answer.ts"
import { type AttachmentText, attachmentText } from "./attachment-text.ts"
import { formReports } from "./forms.ts"
import {
  type OwnershipChangeFailure,
  OwnershipChangeResult,
  type OwnershipChangeTrigger,
  runningOwnershipChangeResult,
} from "./run-result.ts"
import { writeOwnershipChangeRun } from "./runs.ts"
import {
  DAILY_SPEND_CAP_TICKS,
  type ReadStep,
  recordSpend,
  spentTodayBesides,
} from "./spend.ts"
import { readChanges, storeChange, storeFailed } from "./store.ts"
import { WorkersAi } from "./workers-ai.ts"

type ParseRun = Run<OwnershipChangeTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HoldingsDb | WorkersAi

// Ownership changes one run reads, newest first; the rest wait for the next.
// A usual day brings ~12, and history ~10,500, nearly all of them forms the
// rules read: history takes about four weeks of daily runs.
export const MAX_CHANGES_PER_RUN = 400

// Files of one ownership change read at most: its main file and two more,
// as a company's cover letter, its form and a scan of it.
const MAX_FILES_READ = 3

// A `read:` step's own limit: three files of an answer each, at Workers
// AI's timeout (workers-ai.ts), take at most six minutes.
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
      readonly outcome: "failed"
      readonly failure: OwnershipChangeFailure
      readonly costTicks: number
    }
  // Left for the next run: `refused` when Workers AI itself was down, slow
  // or refusing, not when the stage binds no AI or a store couldn't be
  // reached.
  | {
      readonly outcome: "waiting"
      readonly refused: boolean
      readonly failure: OwnershipChangeFailure
      readonly costTicks: number
    }
  // Not sent to Workers AI: the day's spend had reached the cap.
  | { readonly outcome: "over-cap"; readonly costTicks: number }

const fileName = Effect.fnUntraced(function* (path: string) {
  return path.slice(path.lastIndexOf("/") + 1)
})

// A stored file and its text: undefined when it has none to read, as a
// scan, or why our reader can't read it. Null when the file is gone.
const textOf = Effect.fnUntraced(function* (objectKey: string) {
  const file = yield* heldFile(objectKey)
  if (file === undefined) return null
  if (file.bytes > MAX_PDF_BYTES)
    return {
      unreadable: `The PDF is over ${MAX_PDF_BYTES.toLocaleString("en-US")} bytes`,
    }
  const bytes = yield* (yield* ArchiveBucket).getBytes(file.objectKey)
  if (bytes === undefined) return null
  const held = new Uint8Array(bytes)
  return yield* attachmentText(held).pipe(
    Effect.map((text) => ({ bytes: held, text })),
    Effect.catchTag("AttachmentUnreadable", ({ message }) =>
      Effect.succeed({ unreadable: message })
    )
  )
})

// Why none of a change's `files` gave figures, naming those that are scans
// and those our reader can't read, with why.
const noFigures = Effect.fnUntraced(function* (
  files: number,
  scans: ReadonlyArray<string>,
  unreadable: ReadonlyArray<string>
) {
  const why = [
    ...(scans.length > 0
      ? [`no text to read in ${scans.join(", ")}, as in a scan`]
      : []),
    ...unreadable,
  ]
  return files === 0
    ? "The disclosure archive has no file of it"
    : why.length > 0
      ? `No figures found, and ${why.join(", and ")}`
      : "No figures found in its files"
})

// The reports of a file's `attachment` text: the forms' rules', or Workers
// AI's when they can't read it, unless the day's spend has reached the cap.
const reportsOf = Effect.fnUntraced(function* (
  step: ReadStep,
  path: string,
  attachment: AttachmentText
) {
  const form = yield* formReports(attachment)
  if (Option.isSome(form))
    return { outcome: "read" as const, reports: form, costTicks: 0 }
  if ((yield* spentTodayBesides(step)) >= DAILY_SPEND_CAP_TICKS)
    return { outcome: "over-cap" as const, costTicks: 0 }
  const answer = yield* (yield* WorkersAi).read(attachment.text)
  yield* recordSpend(step, path, answer.costTicks)
  return {
    outcome: "read" as const,
    reports: Option.map(yield* answerOf(answer.text), ({ reports }) => reports),
    costTicks: answer.costTicks,
  }
})

// Reads `change` and stores what it holds. Only Workers AI being
// unavailable or a store that can't be reached fails it.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const readChange = Effect.fnUntraced(function* (
  run: RunId,
  change: OwnershipChange
) {
  const now = DateTime.formatIso(yield* DateTime.now)
  const files = (yield* storedAttachmentsOf([change.disclosure])).slice(
    0,
    MAX_FILES_READ
  )
  let costTicks = 0
  // Files with no text to read, by name, and why others can't be read.
  const scans: Array<string> = []
  const unreadable: Array<string> = []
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
    const file = yield* textOf(objectKey)
    if (file === null) continue
    if ("unreadable" in file) {
      unreadable.push(
        `${yield* fileName(path)} can't be read: ${file.unreadable}`
      )
      continue
    }
    if (file.text === undefined) {
      scans.push(yield* fileName(path))
      continue
    }
    const read = yield* reportsOf(
      { run, disclosure: change.disclosure },
      path,
      file.text
    )
    costTicks += read.costTicks
    if (read.outcome === "over-cap")
      return { outcome: "over-cap", costTicks } satisfies StepRead
    if (Option.isNone(read.reports))
      return yield* failed(
        `Workers AI's answer for ${yield* fileName(path)} isn't the schema's`
      )
    if (!(yield* hasFigures(read.reports.value))) continue
    const published = yield* publishedAt(change.disclosure)
    if (Option.isNone(published))
      return yield* failed("The disclosure key has no publish time")
    const rows = yield* checked(read.reports.value, change.day)
    yield* storeChange(
      {
        change,
        publishedAt: published.value,
        path,
        sha256: yield* sha256Hex(file.bytes),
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
  return yield* failed(yield* noFigures(files.length, scans, unreadable))
})

const waitingRead = (
  change: OwnershipChange,
  message: string,
  refused: boolean
): Effect.Effect<StepRead> =>
  Effect.map(runError(message), (cut) => ({
    outcome: "waiting",
    refused,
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
  const refusals = reads.flatMap((read) =>
    read.outcome === "waiting" && read.refused ? [read.failure.message] : []
  )
  const result = OwnershipChangeResult.make({
    ...(yield* finishedResult(run)),
    outcome: failures.length === 0 && overCap === 0 ? "complete" : "partial",
    changesParsed: count("parsed"),
    changesNotAddingUp: reads.filter(
      (read) => read.outcome === "parsed" && !read.addsUp
    ).length,
    changesFailed: count("failed"),
    changesWaiting: count("waiting"),
    changesRefused: refusals.length,
    changesOverCap: overCap,
    refusalError: refusals.at(-1) ?? null,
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
    // Past the cap, the forms' rules read on, and only a change for Workers
    // AI waits for the next day.
    for (const [index, change] of changes.entries()) {
      const step = yield* Effect.result(
        steps.do(
          `read:${index + 1}`,
          readChange(run.id, change).pipe(
            Effect.catchTags({
              WorkersAiUnavailable: ({ message }) =>
                waitingRead(change, message, true),
              WorkersAiUnbound: ({ message }) =>
                waitingRead(change, message, false),
            })
          ),
          { timeout: READ_STEP_TIMEOUT }
        )
      )
      reads.push(
        Result.isSuccess(step)
          ? step.success
          : yield* waitingRead(
              change,
              // Only a store fails the step, and HoldingsDb's and
              // ArchiveDb's errors carry no message of their own.
              step.failure.message || "A store couldn't be reached",
              false
            )
      )
    }
    return yield* steps.do("summary", summary(run, reads, more))
  }
)
