// One ownership-change parse run (spec apinrdw/kumora#1099): `plan`, which
// opens the run's record, a `plan:<month>` step a month, which list the
// disclosure archive's ownership changes this parser version hasn't read,
// newest first, one `read:<n>` step per ownership change, then `summary`.
// Each is read from our PDF reader's text, its main file first: by the
// forms' rules (forms.ts) over every file, then, when none of them gives
// figures, by Workers AI over those the rules can't read, whose answer is
// rejected when a share figure of it isn't in the file's text
// (figures-in-text.ts). What either answers is checked by the plain rules
// (answer.ts). A file with no text, a scan, isn't read. Workers AI down, slow or refusing leaves it for the next run,
// the run partial.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { type WibDate, wibDateAt } from "@workspace/relay"
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { DateTime, Effect, Option, Result } from "effect"

import type { ArchiveDb } from "../archive/archive-db.ts"
import type { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import { sha256Hex } from "../archive/hash.ts"
import { type Run, type RunId, runError } from "../archive/run.ts"
import { readFile } from "../disclosures/attachment-file.ts"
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
import { isRead } from "../holdings/read-at-version.ts"
import { MAX_PDF_BYTES, PDF_TOO_LARGE } from "../holdings/pdf.ts"
import { answerOf, checked, hasFigures, type Report } from "./answer.ts"
import { AttachmentUnreadable, attachmentText } from "./attachment-text.ts"
import { missingFigure } from "./figures-in-text.ts"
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
  spentBy,
  spentInRun,
  spentTodayBesides,
} from "./spend.ts"
import {
  overCapOn,
  readChanges,
  storeChange,
  storeFailed,
  storeOverCap,
  storeRejected,
} from "./store.ts"
import { WorkersAi } from "./workers-ai.ts"

type ParseRun = Run<OwnershipChangeTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HoldingsDb | WorkersAi

// Ownership changes one run reads, newest first; the rest wait for the next.
// A usual day brings ~12, and history ~10,900, nearly all of them forms the
// rules read: history takes about 28 runs, a day and a bit of the catch-up
// cron's hourly ones (schedule.ts).
export const MAX_CHANGES_PER_RUN = 400

// Files of one ownership change read at most: its main file and two more,
// as a company's cover letter, its form and a scan of it.
const MAX_FILES_READ = 3

// A `read:` step's own limit: three files of an answer each, at Workers
// AI's timeout (workers-ai.ts), take at most six minutes.
const READ_STEP_TIMEOUT = "15 minutes"

// Failures and waits a run's record keeps, of those it counts.
const MAX_FAILURES_SHOWN = 100

// The newest of the month's ownership changes not read yet, or whose current
// main file is another than the one read, newest first: one more than a run
// reads at most. Those that went over the cap on today's WIB day are passed
// over, so the forms behind them are read on the day's next runs, and
// planned again the next day.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const waitingOf = Effect.fnUntraced(function* (
  from: WibDate,
  through: WibDate
) {
  const today = yield* wibDateAt(yield* DateTime.now)
  let waiting: Array<OwnershipChange> = []
  let page = yield* ownershipChanges(from, through)
  while (page.length > 0) {
    const keys = page.map(({ disclosure }) => disclosure)
    const reads = yield* readChanges(keys)
    const overCap = yield* overCapOn(today, keys)
    const unread: Array<OwnershipChange> = []
    for (const change of page)
      if (!overCap.has(change.disclosure) && !(yield* isRead(reads, change)))
        unread.push(change)
    waiting = [...waiting, ...unread]
      .sort((a, b) => (a.disclosure < b.disclosure ? 1 : -1))
      .slice(0, MAX_CHANGES_PER_RUN + 1)
    page =
      page.length < REPORTS_A_PAGE
        ? []
        : yield* ownershipChanges(from, through, page.at(-1)?.disclosure)
  }
  return waiting
})

// The ownership changes to read, newest first, and whether more wait that a
// run could read today, a month a step back to IDX's first disclosure day:
// those over today's cap don't, so the catch-up cron stops once only they
// are left.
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
    }
  | {
      readonly outcome: "failed"
      readonly failure: OwnershipChangeFailure
    }
  // Left for the next run: `refused` when Workers AI itself was down, slow
  // or refusing, not when the stage binds no AI or a store couldn't be
  // reached.
  | {
      readonly outcome: "waiting"
      readonly refused: boolean
      readonly failure: OwnershipChangeFailure
    }
  // Not sent to Workers AI: the day's spend had reached the cap.
  | { readonly outcome: "over-cap" }

const fileName = Effect.fnUntraced(function* (path: string) {
  return path.slice(path.lastIndexOf("/") + 1)
})

// A stored file and its text: undefined when it has none to read, as a
// scan, or why our reader can't read it. Null when the file is gone. Whether
// its object is a pointer is found in the same read as its bytes: an
// attachment migration run may move a whole copy at any moment (readFile).
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
const textOf = Effect.fnUntraced(function* (objectKey: string) {
  return yield* readFile(
    objectKey,
    MAX_PDF_BYTES,
    () => new AttachmentUnreadable({ message: PDF_TOO_LARGE })
  ).pipe(
    Effect.flatMap((held) =>
      held === undefined
        ? Effect.succeed(null)
        : attachmentText(held).pipe(
            Effect.map((text) => ({ bytes: held, text }))
          )
    ),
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

// A stored file of a change.
interface ChangeFile {
  readonly path: string
  readonly objectKey: string
}

// A file that gave figures: its path, its bytes and the reports read.
interface FileRead {
  readonly path: string
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly reports: ReadonlyArray<Report>
}

// The forms' rules over each of `files` with text: the first that gives
// figures; otherwise those the rules can't read, for Workers AI, the scans
// by name, and why our reader can't read the others.
const byRules = Effect.fnUntraced(function* (files: ReadonlyArray<ChangeFile>) {
  const forAi: Array<ChangeFile> = []
  const scans: Array<string> = []
  const unreadable: Array<string> = []
  for (const { path, objectKey } of files) {
    const file = yield* textOf(objectKey)
    if (file === null) continue
    if ("unreadable" in file)
      unreadable.push(
        `${yield* fileName(path)} can't be read: ${file.unreadable}`
      )
    else if (file.text === undefined) scans.push(yield* fileName(path))
    else {
      const form = yield* formReports(file.text)
      if (Option.isNone(form)) forAi.push({ path, objectKey })
      else if (yield* hasFigures(form.value))
        return {
          read: {
            path,
            bytes: file.bytes,
            reports: form.value,
          } satisfies FileRead,
        }
    }
  }
  return { read: undefined, forAi, scans, unreadable }
})

// What Workers AI's answer for the file `path` gives, held to the file's own
// `text`: its reports; that it isn't the schema's; a share figure that isn't
// in the text, which rejects it; or no figures.
const judged = Effect.fnUntraced(function* (
  path: string,
  text: string,
  answer: string | null
) {
  const decoded = yield* answerOf(answer)
  if (Option.isNone(decoded)) return { outcome: "not-schema" as const, path }
  const { reports } = decoded.value
  const missing = yield* missingFigure(reports, text)
  if (Option.isSome(missing))
    return {
      outcome: "rejected" as const,
      message:
        `Workers AI's answer for ${yield* fileName(path)} has ` +
        `${missing.value.toLocaleString("en-US")} shares, which its text ` +
        "doesn't state",
    }
  return (yield* hasFigures(reports))
    ? { outcome: "figures" as const, reports }
    : { outcome: "none" as const }
})

// Workers AI over one file with text, while the day's spend is under the cap:
// what it gives, the cap, or a refusal, which is Workers AI's to give again
// or not, so it never fails the change for the parser version.
const askedOf = Effect.fnUntraced(function* (
  step: ReadStep,
  { path, objectKey }: ChangeFile
) {
  const file = yield* textOf(objectKey)
  if (file === null || "unreadable" in file || file.text === undefined)
    return { outcome: "none" as const }
  if ((yield* spentTodayBesides(step)) >= DAILY_SPEND_CAP_TICKS)
    return { outcome: "over-cap" as const }
  const answer = yield* (yield* WorkersAi).read(file.text.text)
  yield* recordSpend(step, path, answer)
  if (answer.refusal !== null)
    return {
      outcome: "refused" as const,
      message: `Workers AI refused: ${answer.refusal}`,
    }
  const found = yield* judged(path, file.text.text, answer.text)
  return found.outcome === "figures"
    ? {
        outcome: "read" as const,
        read: { path, bytes: file.bytes, reports: found.reports },
      }
    : found
})

// Workers AI over each of `files` in turn, each opened again, so one file's
// text is held at a time, as attachment-text.ts bounds one: the first that
// gives figures, the cap, an answer that refuses, one that isn't the
// schema's, or none. The files after one whose answer is rejected are still
// tried, as after one with no figures: a cover letter's made-up figures don't
// hide the form behind it, whose own answer is held to its own text. When no
// file gives figures, the first rejection is why.
const byWorkersAi = Effect.fnUntraced(function* (
  step: ReadStep,
  files: ReadonlyArray<ChangeFile>
) {
  let rejected: { outcome: "rejected"; message: string } | undefined
  for (const file of files) {
    const found = yield* askedOf(step, file)
    if (found.outcome === "rejected") rejected ??= found
    else if (found.outcome === "not-schema") return rejected ?? found
    else if (found.outcome !== "none") return found
  }
  return rejected ?? { outcome: "none" as const }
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
  }))

// Reads `change` and stores what it holds. The forms' rules try each of its
// files first, the first with figures read; only when none has them does
// Workers AI read those the rules can't. So an unbound or unavailable
// Workers AI, or the cap, leaves a change waiting only when no file of it is
// a form the rules read. Workers AI refusing in its answer leaves it waiting
// as refused; an answer of its that is rejected fails the change for the
// parser version, so it isn't asked again every run. Only Workers AI being
// unavailable or a store that can't be reached fails the step.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const readChange = Effect.fnUntraced(function* (
  run: RunId,
  change: OwnershipChange
) {
  const step = { run, disclosure: change.disclosure } satisfies ReadStep
  const now = DateTime.formatIso(yield* DateTime.now)
  const files = (yield* storedAttachmentsOf([change.disclosure])).slice(
    0,
    MAX_FILES_READ
  )
  const failed = Effect.fnUntraced(function* (
    message: string,
    store: typeof storeFailed = storeFailed
  ) {
    yield* store(change, message, yield* spentBy(step), now)
    return {
      outcome: "failed" as const,
      failure: {
        disclosure: change.disclosure,
        stockCode: change.stockCode,
        message,
      },
    } satisfies StepRead
  })
  const parsed = Effect.fnUntraced(function* ({
    path,
    bytes,
    reports,
  }: FileRead) {
    const published = yield* publishedAt(change.disclosure)
    const rows = yield* checked(reports, change.day)
    yield* storeChange(
      {
        change,
        publishedAt: published,
        path,
        sha256: yield* sha256Hex(bytes),
        reports: rows,
        costTicks: yield* spentBy(step),
      },
      now
    )
    return {
      outcome: "parsed",
      addsUp: rows.every(({ addsUp }) => addsUp),
    } satisfies StepRead
  })
  const rules = yield* byRules(files)
  if (rules.read !== undefined) return yield* parsed(rules.read)
  const ai = yield* byWorkersAi(step, rules.forAi)
  if (ai.outcome === "read") return yield* parsed(ai.read)
  if (ai.outcome === "over-cap") {
    yield* storeOverCap(change, yield* wibDateAt(yield* DateTime.now))
    return { outcome: "over-cap" } satisfies StepRead
  }
  if (ai.outcome === "refused")
    return yield* waitingRead(change, ai.message, true)
  if (ai.outcome === "rejected") return yield* failed(ai.message, storeRejected)
  return yield* failed(
    ai.outcome === "not-schema"
      ? `Workers AI's answer for ${yield* fileName(ai.path)} isn't the schema's`
      : yield* noFigures(files.length, rules.scans, rules.unreadable)
  )
})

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
    costTicks: yield* spentInRun(run.id),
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
