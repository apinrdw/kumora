// One disclosure run: `plan`, `fields`, one `list:<day>` step per disclosure day of
// the last RECENT_DAYS, newest first, `backfill`, a `list:<day>` step per
// older day it takes up that isn't listed whole, `waiting`, one `files:<n>`
// step per FILES_PER_STEP waiting attachments, then `summary`. Each step's body is an
// Effect; the run itself only orders the steps, so it holds nothing a
// Workflow replay could change. Spec apinrdw/kumora#715, #716 and #718.
//
// A `list:` step stores the versions the archive lacks and indexes their
// attachments as waiting; the `files:` steps store waiting attachments, at
// most FILES_PER_RUN a run: the recent days' newest day first, then the
// older days' in the order the run took them up, and within a day the newest
// disclosure's first. Of the older days' attachments, at most RETRIES_PER_RUN
// are ones that failed before. An attachment that isn't stored stays waiting
// in the index, so a later run takes it up without listing its day again.
// `fields` fills versions stored without their fields, and asks IDX nothing.
import {
  STEP_RESULT_BYTES,
  type StepConfig,
  type StepFailed,
  type WorkflowSteps,
} from "@workspace/server"
import { type WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Duration, Effect } from "effect"
import { HttpClient, type HttpClientError } from "effect/http"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import {
  type Run,
  runError,
  type RunId,
  STORE_SLOWEST_ANSWER,
} from "../archive/run.ts"
import {
  dayBefore,
  disclosureDayOf,
  FIRST_DISCLOSURE_DAY,
  listedWhole,
  RECENT_DAYS,
} from "./disclosure-day.ts"
import {
  failedCounts,
  fillFields,
  indexVersions,
  isAttachmentStored,
  type ListedDay,
  listedDays,
  markAttachmentFailed,
  markAttachmentStored,
  recordDayListed,
  recordDaysComplete,
  heldVersions,
  pendingFields,
  versionsIndexedBy,
  type WaitingAttachment,
  waitingAttachments,
  waitingCount,
} from "./disclosure-index.ts"
import { IDX_REQUEST_TIMEOUT } from "./http.ts"
import {
  attachmentKey,
  attachmentUrl,
  type DisclosureKey,
  DisclosureLanguage,
  versionKey,
} from "./key.ts"
import {
  forEachListedPage,
  type ListedVersion,
  MAX_DAY_PAGES,
  MAX_KEY_LENGTH,
  MAX_PATH_LENGTH,
  PAGE_SIZE,
  storedContent,
  storedFields,
} from "./listing.ts"
import {
  DisclosureRunResult,
  type DisclosureTrigger,
  type NotStoredAttachment,
  runningDisclosureResult,
  type UnlistedDay,
} from "./run-result.ts"
import { writeDisclosureRun } from "./runs.ts"

type DisclosureRun = Run<DisclosureTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HttpClient.HttpClient

// The most days one run walks back to from the recent ones, beside the begun
// days it takes up without listing. A day of ~200 disclosures waits ~500
// attachments, so the budget stops a run after two or three; the cap bounds a
// run's steps (at most RECENT_DAYS + 31 `list:`, 40 `files:` and 5 more,
// against a Workflow's default 10,000) where days hold nothing, as before
// IDX's first disclosure or on a holiday.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
const MAX_BACKFILL_DAYS = 31

// Attachments one `files:` step stores, FILE_CONCURRENCY at a time.
const FILES_PER_STEP = 25
const FILE_CONCURRENCY = 2

// How long one attachment's download may take, from its request until its
// body has streamed into the bucket: ~300 MB at 1 MB/s, against IDX's average ~220 KB (spec
// apinrdw/kumora#715). One that takes longer fails as a download does. Its
// size alone never does: the body streams in, PUT_PART_BYTES at a time
// (../archive/bucket.ts), so a step holds FILE_CONCURRENCY parts at most.
const DOWNLOAD_TIMEOUT = "5 minutes"

// The bytes a waiting attachment takes in the `waiting` step's result at
// most: its key and path at their longest, and JSON's quotes and names.
const MAX_WAITING_BYTES = MAX_KEY_LENGTH + MAX_PATH_LENGTH + 64

// Room in a step result for what doesn't grow with its attachments.
const FIXED_RESULT_BYTES = 4096

// The most attachments one run stores: a round number below as many as the
// `waiting` step's result can name, 1,573. At ~220 KB each, ~220 MB a run.
export const FILES_PER_RUN = Math.min(
  1000,
  Math.floor((STEP_RESULT_BYTES - FIXED_RESULT_BYTES) / MAX_WAITING_BYTES)
)

// The most attachments of the older days a run tries again after a failed
// download. The rest of its budget goes to those never tried, so files IDX
// won't serve don't hold up the walk however many wait.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
export const RETRIES_PER_RUN = Math.floor(FILES_PER_RUN / 4)

// The most attachments a run's record names among those it couldn't store;
// it counts all of them in attachmentsWaiting.
const MAX_NOT_STORED_SHOWN = 50

// Versions a `list:` step stores at once: each is a check and a put.
const VERSION_CONCURRENCY = 10

// The most versions a run's `fields` step fills, FIELDS_CONCURRENCY at a
// time: ~8 minutes at STORE_SLOWEST_ANSWER a read and a write, and seconds
// as they usually answer, against ~200 versions a day. The step holds
// FIELDS_CONCURRENCY versions at once, each at most the page it came in
// (MAX_PAGE_BYTES in listing.ts).
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0151-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
export const FIELDS_PER_RUN = 250
const FIELDS_CONCURRENCY = 2

// A `files:` step's timeout: its rounds of FILE_CONCURRENCY downloads in
// turn, each its request and body within DOWNLOAD_TIMEOUT, and its three
// other calls to the stores (stored already, the object there, the index).
// ~66 minutes.
// `plan`, `fields`, `backfill`, `waiting` and `summary` keep the runtime's 10 minutes.
const filesStep = Effect.sync((): StepConfig => ({
  timeout:
    Math.ceil(FILES_PER_STEP / FILE_CONCURRENCY) *
    (Duration.toMillis(DOWNLOAD_TIMEOUT) +
      3 * Duration.toMillis(STORE_SLOWEST_ANSWER)),
}))

// A `list:` step's timeout: both languages' MAX_DAY_PAGES pages in turn,
// each a request and its versions' check and put, VERSION_CONCURRENCY at a
// time, then the index's held versions, its insert and the day's record.
// ~89 minutes; a usual day's ~400 versions take ~2 at STORE_SLOWEST_ANSWER,
// but an annual-report deadline a run backfills would take ~18, past the
// runtime's 10: IDX listed 1,773 disclosures in each language on 2024-04-30.
const listStep = Effect.sync((): StepConfig => ({
  timeout:
    DisclosureLanguage.literals.length *
    MAX_DAY_PAGES *
    (Duration.toMillis(IDX_REQUEST_TIMEOUT) +
      (2 * Math.ceil(PAGE_SIZE / VERSION_CONCURRENCY) + 3) *
        Duration.toMillis(STORE_SLOWEST_ANSWER)),
}))

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)

// The RECENT_DAYS disclosure days to the run's start, newest first.
const recentDays = Effect.fnUntraced(function* (run: DisclosureRun) {
  const start = DateTime.fromDateUnsafe(run.startedAt)
  return yield* Effect.forEach(
    Array.from({ length: RECENT_DAYS }, (_, back) => back),
    (back) => wibDateAt(DateTime.subtract(start, { days: back }))
  )
})

// The run's `running` record, and the days it lists. Its row already holds
// the claim: its start inserted it (../archive/runs.ts).
const plan = Effect.fnUntraced(function* (run: DisclosureRun) {
  yield* writeDisclosureRun(yield* runningDisclosureResult(run))
  return yield* recentDays(run)
})

// Fills one version's fields from the bucket. A read that fails leaves it
// for the next run.
const fillVersion = Effect.fnUntraced(
  function* (key: DisclosureKey) {
    const stored = yield* (yield* ArchiveBucket).get(
      yield* versionKey(key, "id")
    )
    yield* fillFields(key, yield* storedFields(stored?.body))
  },
  Effect.catchTag("BucketError", (error) =>
    Effect.logWarning("A disclosure version's fields couldn't be read", error)
  )
)

// Fills the fields of up to FIELDS_PER_RUN versions stored without them, each
// in a write of its own, so a retry goes on from where its first attempt
// stopped. Answers how many it read.
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0151-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const fillPending = Effect.gen(function* () {
  const keys = yield* pendingFields(FIELDS_PER_RUN)
  yield* Effect.forEach(keys, fillVersion, {
    concurrency: FIELDS_CONCURRENCY,
    discard: true,
  })
  return { read: keys.length }
})

// Stores a version as IDX listed it, unless the bucket holds it: a stored
// version is never written again, and its attachments are those the bucket's
// reply lists, however IDX lists it now. So an attempt that wrote the object
// and failed to index it leaves a retry indexing what it wrote.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
const storeVersion = Effect.fnUntraced(function* (
  language: DisclosureLanguage,
  version: ListedVersion
) {
  const bucket = yield* ArchiveBucket
  const key = yield* versionKey(version.key, language)
  const stored = yield* bucket.get(key)
  if (stored === undefined)
    yield* bucket.put(key, version.reply, { contentType: "application/json" })
  return {
    key: version.key,
    language,
    day: yield* disclosureDayOf(version.key),
    ...(stored === undefined
      ? { paths: version.paths, fields: version.fields }
      : yield* storedContent(version.key, language, stored.body)),
  }
})

// Lists `day` in both languages, and stores each version the index lacks,
// indexing it as `run`'s and its attachments to be stored. What it stores
// comes from the index, so a retry that finds its first attempt's versions
// stores none again, and the versions it counts as added are those the index
// holds as `run`'s, so the retry counts them still. It counts the entries
// the listing skipped, and keeps why for the first MAX_NOT_STORED_SHOWN;
// none of them waits, or fails the run.
// Decision: a malformed disclosure entry is skipped, not failed
// (apps/dashboard/docs/adr/0140-a-malformed-disclosure-entry-is-skipped-not-failed.md)
const listDay = Effect.fnUntraced(function* (day: WibDate, run: RunId) {
  let entriesSkipped = 0
  const skipped: Array<string> = []
  for (const language of DisclosureLanguage.literals) {
    const held = yield* heldVersions(day, language)
    yield* forEachListedPage(
      day,
      language,
      Effect.fnUntraced(function* ({ versions, skipped: skippedHere }) {
        entriesSkipped += skippedHere.length
        for (const message of skippedHere.slice(
          0,
          MAX_NOT_STORED_SHOWN - skipped.length
        ))
          skipped.push(yield* runError(message))
        const fresh = versions.filter(({ key }) => !held.has(key))
        const stored = yield* Effect.forEach(
          fresh,
          (version) => storeVersion(language, version),
          { concurrency: VERSION_CONCURRENCY }
        )
        yield* indexVersions(stored, yield* nowIso, run)
        for (const { key } of fresh) held.add(key)
      })
    )
  }
  yield* recordDayListed(day, yield* nowIso)
  return {
    versionsAdded: yield* versionsIndexedBy(day, run),
    entriesSkipped,
    skipped,
    waiting: yield* waitingCount([day]),
  }
})

// A day the run may backfill: whether it is listed whole already, and if so
// how many of its waiting attachments the run may try.
interface BackfillDay {
  readonly day: WibDate
  readonly listed: boolean
  readonly waiting: number
}

// Whether `row`'s day is begun: listed whole, with attachments waiting.
const isBegun = Effect.fnUntraced(function* (row: ListedDay) {
  return row.waiting > 0 && (yield* listedWhole(row.day, row.listed_at))
})

// The begun days among `rows` the run takes up, newest first, until their
// waiting attachments fill `budget`. Those that failed before count up to
// RETRIES_PER_RUN over all the days, and a day with none left to try is
// passed over, so each taken up costs the budget at least one: at most
// FILES_PER_RUN days.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
const begunDays = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ListedDay>,
  budget: number
) {
  const failed = yield* failedCounts
  const days: Array<BackfillDay> = []
  let left = budget
  let retries = RETRIES_PER_RUN
  for (const row of [...rows].reverse()) {
    if (left <= 0) break
    if (!(yield* isBegun(row))) continue
    const failedBefore = failed.get(row.day) ?? 0
    const retried = Math.min(failedBefore, retries)
    const waiting = row.waiting - failedBefore + retried
    if (waiting === 0) continue
    days.push({ day: row.day, listed: true, waiting })
    retries -= retried
    left -= waiting
  }
  return days
})

// Up to MAX_BACKFILL_DAYS days walking back from the day before `before` to
// IDX's first disclosure day, neither complete nor begun.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
const walkedDays = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ListedDay>,
  before: WibDate
) {
  const listed = new Map(rows.map((row) => [row.day, row]))
  const days: Array<BackfillDay> = []
  for (
    let day = yield* dayBefore(before);
    day >= FIRST_DISCLOSURE_DAY && days.length < MAX_BACKFILL_DAYS;
    day = yield* dayBefore(day)
  ) {
    const row = listed.get(day)
    if (row === undefined) days.push({ day, listed: false, waiting: 0 })
    else if (row.complete_at === null && !(yield* isBegun(row)))
      days.push({
        day,
        listed: yield* listedWhole(day, row.listed_at),
        waiting: 0,
      })
  }
  return days
})

// How many attachments of the run's recent days wait, and the days older than
// them that aren't complete, in the order the run takes them up: those begun,
// then those it walks back to.
const backfill = Effect.fnUntraced(function* (recent: ReadonlyArray<WibDate>) {
  const before = recent.at(-1) ?? FIRST_DISCLOSURE_DAY
  const rows = yield* listedDays(FIRST_DISCLOSURE_DAY)
  const recentWaiting = yield* waitingCount(recent)
  const begun = yield* begunDays(
    rows.filter((row) => row.day < before && row.complete_at === null),
    FILES_PER_RUN - recentWaiting
  )
  return {
    recentWaiting,
    days: [...begun, ...(yield* walkedDays(rows, before))],
  }
})

// Of `days`, each older than the run's recent days, those now complete:
// listed whole, with nothing waiting.
const completeDays = Effect.fnUntraced(function* (
  days: ReadonlyArray<WibDate>
) {
  const [first] = days
  if (first === undefined) return []
  const oldest = days.reduce((day, other) => (other < day ? other : day), first)
  const complete: Array<WibDate> = []
  for (const row of yield* listedDays(oldest))
    if (
      days.includes(row.day) &&
      row.waiting === 0 &&
      (yield* listedWhole(row.day, row.listed_at))
    )
      complete.push(row.day)
  return complete
})

// Why an attachment couldn't be downloaded; the next run tries it again.
const downloadFailure = Effect.fnUntraced(function* (
  error: HttpClientError.HttpClientError
) {
  return yield* runError(
    error.reason._tag === "StatusCodeError"
      ? `IDX answered ${error.reason.response.status}`
      : `IDX couldn't be read: ${error.reason.message}`
  )
})

// What a `files:` step did with one attachment.
type FileOutcome =
  | { readonly stored: true }
  | {
      readonly stored: false
      readonly attachment: WaitingAttachment
      readonly message: string
    }

const STORED: FileOutcome = { stored: true }

// Downloads one attachment from www.idx.id and streams it into the bucket,
// unless the index says it is stored, or the bucket holds it: an attempt
// that wrote the object and failed to index it left the attachment stored,
// so a retry indexes the object as it is, and IDX isn't asked again. A
// download that fails, or outlasts DOWNLOAD_TIMEOUT, is recorded in the
// index and left waiting; a store that fails fails the step, which the
// runtime retries.
// Decision: a stored disclosure version or attachment is never fetched again
// (apps/dashboard/docs/adr/0137-a-stored-disclosure-is-never-fetched-again.md)
const storeAttachment = Effect.fnUntraced(function* (
  attachment: WaitingAttachment
) {
  if (yield* isAttachmentStored(attachment)) return STORED
  const bucket = yield* ArchiveBucket
  const key = yield* attachmentKey(attachment.disclosure, attachment.path)
  const held = yield* bucket.size(key)
  if (held !== undefined) {
    yield* markAttachmentStored(attachment, yield* nowIso, held)
    return STORED
  }
  const url = yield* attachmentUrl(attachment.path)
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  const stored = yield* client.get(url).pipe(
    Effect.flatMap((response) =>
      bucket.putStream(key, response.stream, {
        contentType:
          response.headers["content-type"] ?? "application/octet-stream",
      })
    ),
    Effect.map((bytes) => ({ bytes, message: undefined })),
    Effect.catchTag("HttpClientError", (error) =>
      Effect.map(downloadFailure(error), (message) => ({
        bytes: 0,
        message,
      }))
    ),
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () =>
        Effect.succeed({
          bytes: 0,
          message: `IDX's file didn't download in ${DOWNLOAD_TIMEOUT}`,
        }),
    })
  )
  if (stored.message !== undefined) {
    yield* markAttachmentFailed(attachment, yield* nowIso, stored.message)
    const failed: FileOutcome = {
      stored: false,
      attachment,
      message: stored.message,
    }
    return failed
  }
  yield* markAttachmentStored(attachment, yield* nowIso, stored.bytes)
  return STORED
})

const storeFiles = Effect.fnUntraced(function* (
  attachments: ReadonlyArray<WaitingAttachment>
) {
  return yield* Effect.forEach(attachments, storeAttachment, {
    concurrency: FILE_CONCURRENCY,
  })
})

// Stores `waiting` in `files:` steps of FILES_PER_STEP, and answers how
// many it stored; each it couldn't goes to `notStored`.
const storeWaiting = Effect.fnUntraced(function* (
  steps: WorkflowSteps<StepServices>,
  waiting: ReadonlyArray<WaitingAttachment>,
  notStored: Array<NotStoredAttachment>
) {
  const config = yield* filesStep
  let stored = 0
  for (let start = 0; start < waiting.length; start += FILES_PER_STEP) {
    const batch = waiting.slice(start, start + FILES_PER_STEP)
    const outcomes = yield* steps
      .do(`files:${start / FILES_PER_STEP}`, storeFiles(batch), config)
      .pipe(
        // Its stores failed past their retries: none of its attachments
        // counts as stored by this run, and each waits for the next.
        Effect.catchTag("StepFailed", ({ message }) =>
          Effect.succeed(
            batch.map((attachment): FileOutcome => ({
              stored: false,
              attachment,
              message,
            }))
          )
        )
      )
    for (const outcome of outcomes)
      if (outcome.stored) stored += 1
      else
        notStored.push({
          disclosure: outcome.attachment.disclosure,
          path: outcome.attachment.path,
          message: outcome.message,
        })
  }
  return stored
})

const finishedResult = Effect.fnUntraced(function* (run: DisclosureRun) {
  return { ...(yield* runningDisclosureResult(run)), finishedAt: yield* nowIso }
})

// What a run has done so far, which its record carries.
type RunProgress = Pick<
  DisclosureRunResult,
  | "days"
  | "backfillDays"
  | "unlistedDays"
  | "versionsAdded"
  | "entriesSkipped"
  | "skipped"
  | "attachmentsStored"
  | "notStored"
>

// Records the backfilled days now complete, and the run's result.
const summary = Effect.fnUntraced(function* (
  run: DisclosureRun,
  progress: RunProgress
) {
  const { days, backfillDays, unlistedDays, entriesSkipped, notStored } =
    progress
  yield* recordDaysComplete(yield* completeDays(backfillDays), yield* nowIso)
  const attachmentsWaiting = yield* waitingCount([...days, ...backfillDays])
  const result = DisclosureRunResult.make({
    ...(yield* finishedResult(run)),
    ...progress,
    // Anything of the days it took up left waiting makes the run partial: a
    // download that failed, or one past the run's budget, which the next
    // run takes up first. So does a listing entry it skipped, and an older
    // day whose listing it couldn't read.
    // Decision: each disclosure run backfills the newest incomplete days with its leftover budget
    // (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
    outcome:
      notStored.length === 0 &&
      attachmentsWaiting === 0 &&
      entriesSkipped === 0 &&
      unlistedDays.length === 0
        ? "complete"
        : "partial",
    attachmentsWaiting,
    skipped: progress.skipped.slice(0, MAX_NOT_STORED_SHOWN),
    notStored: notStored.slice(0, MAX_NOT_STORED_SHOWN),
  })
  yield* writeDisclosureRun(result)
  return result
})

// A recent day's listing couldn't be read: the run is failed with its
// message.
const recordFailure = Effect.fnUntraced(function* (
  run: DisclosureRun,
  progress: RunProgress,
  error: string
) {
  const result = DisclosureRunResult.make({
    ...(yield* finishedResult(run)),
    ...progress,
    outcome: "failed",
    skipped: progress.skipped.slice(0, MAX_NOT_STORED_SHOWN),
    notStored: progress.notStored.slice(0, MAX_NOT_STORED_SHOWN),
    error: yield* runError(error),
  })
  yield* writeDisclosureRun(result)
  return result
})

export const disclosureRun = Effect.fn("disclosureRun")(function* (
  steps: WorkflowSteps<StepServices>,
  run: DisclosureRun
): Effect.fn.Return<DisclosureRunResult, StepFailed> {
  const days = yield* steps.do("plan", plan(run))
  // What it leaves pending, the next run takes up.
  yield* steps.do("fields", fillPending).pipe(Effect.ignore({ log: "Warn" }))
  const backfillDays: Array<WibDate> = []
  const unlistedDays: Array<UnlistedDay> = []
  const skipped: Array<string> = []
  const notStored: Array<NotStoredAttachment> = []
  const progress = {
    days,
    backfillDays,
    unlistedDays,
    versionsAdded: 0,
    entriesSkipped: 0,
    skipped,
    attachmentsStored: 0,
    notStored,
  }
  const listConfig = yield* listStep
  const listing = (day: WibDate) =>
    steps.do(`list:${day}`, listDay(day, run.id), listConfig)
  const count = (listed: Effect.Success<ReturnType<typeof listing>>) => {
    progress.versionsAdded += listed.versionsAdded
    progress.entriesSkipped += listed.entriesSkipped
    skipped.push(...listed.skipped)
    return listed.waiting
  }
  // A recent day's listing that can't be read fails the run.
  for (const day of days)
    count(
      yield* failingRun(steps, listing(day), (message) =>
        recordFailure(run, progress, message)
      )
    )
  // The waiting attachments of an older day it lists, or undefined when
  // its listing can't be read.
  const listOlder = (day: WibDate) =>
    listing(day).pipe(
      Effect.map(count),
      Effect.catchTag("StepFailed", ({ message }) =>
        Effect.map(runError(message), (error) => {
          unlistedDays.push({ day, message: error })
          return undefined
        })
      )
    )
  // What the recent days leave of the run's budget goes to the newest days
  // not complete, those an earlier run began first: each listed whole
  // already is taken up as it stands, each other listed first, until their
  // waiting attachments the run may try fill the budget. An older day whose listing can't be
  // read is left for the next run, named on the run's record, and the run
  // takes up the day before it.
  // Decision: each disclosure run backfills the newest incomplete days with its leftover budget
  // (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
  const older = yield* steps.do("backfill", backfill(days))
  let budget = FILES_PER_RUN - older.recentWaiting
  for (const { day, listed, waiting } of older.days) {
    if (budget <= 0) break
    const taken = listed ? waiting : yield* listOlder(day)
    if (taken === undefined) continue
    budget -= taken
    backfillDays.push(day)
  }
  const waiting = yield* steps.do(
    "waiting",
    waitingAttachments(days, backfillDays, {
      files: FILES_PER_RUN,
      retries: RETRIES_PER_RUN,
    })
  )
  progress.attachmentsStored = yield* storeWaiting(steps, waiting, notStored)
  return yield* steps.do("summary", summary(run, progress))
})
