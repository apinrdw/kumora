// One disclosure run: `plan`, `fields`, `categories`, one `list:<day>` step per
// disclosure day of the last RECENT_DAYS, newest first, `backfill`, a
// `list:<day>` step per older day it takes up that isn't listed whole, a
// `recheck:<day>` step per older complete day it lists once more for revisions,
// `waiting`, one `files:<n>` step per FILES_PER_STEP waiting attachments, then
// `summary`. Each step's body is an Effect; the run itself only orders the
// steps, so it holds nothing a Workflow replay could change. Spec
// apinrdw/kumora#715, #716 and #718.
//
// A `list:` step stores the versions the archive lacks, and the revisions of
// those it holds that IDX now lists with another title or other attachment
// paths, and indexes their attachments as waiting; the `files:` steps store
// waiting attachments, at most FILES_PER_RUN a run: the recent days' newest day
// first, then the older days' in the order the run took them up, and within a
// day the newest disclosure's first, but those storing failed before after the
// others. Of the older days' attachments, at most RETRIES_PER_RUN are ones
// whose download failed before, and as many are ones that failed to be stored.
// An attachment that isn't stored stays waiting in the index, so a later run
// takes it up without listing its day again. A `not-stored:<n>` step records
// the failure of a `files:<n>` step.
// `fields` fills versions stored without their fields, and `categories`
// decides again the categories of versions decided under older rules; both
// ask IDX nothing. With budget left after the backfill, a `recheck:<day>`
// step lists each of up to MAX_RECHECK_DAYS complete days no run has listed
// for revisions.
import {
  STEP_RESULT_BYTES,
  type StepConfig,
  type StepFailed,
  type WorkflowSteps,
} from "@workspace/server"
import { WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Duration, Effect, Schema } from "effect"
import type { HttpClient } from "effect/http"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import {
  type Run,
  runError,
  type RunId,
  STORE_SLOWEST_ANSWER,
} from "../archive/run.ts"
import { categoryOf } from "./disclosure-category.ts"
import {
  dayBefore,
  disclosureDayOf,
  FIRST_DISCLOSURE_DAY,
  listedWhole,
  RECENT_DAYS,
} from "./disclosure-day.ts"
import {
  type Failed,
  failedCounts,
  olderCategories,
  recordCategories,
  fillFields,
  indexedVersions,
  type IndexedVersion,
  indexRevision,
  indexVersions,
  type ListedDay,
  listedDays,
  markStepNotStored,
  markStorageFailed,
  type ReadDigest,
  recordDayListed,
  recordDigests,
  recordDaysComplete,
  recordRevisionsChecked,
  revisionsAddedBy,
  pendingFields,
  uncheckedDays,
  versionsIndexedBy,
  type WaitingAttachment,
  waitingAttachments,
  waitingCount,
} from "./disclosure-index.ts"
import { IDX_REQUEST_TIMEOUT } from "./http.ts"
import {
  type DisclosureKey,
  DisclosureLanguage,
  Revision,
  revisionKey,
  versionKey,
} from "./key.ts"
import {
  forEachListedPage,
  type ListedVersion,
  MAX_DAY_DISCLOSURES,
  MAX_DAY_REQUESTS,
  MAX_KEY_LENGTH,
  MAX_PATH_LENGTH,
  storedContent,
  storedFields,
} from "./listing.ts"
import {
  DisclosureRunResult,
  MAX_NOT_STORED_SHOWN,
  type DisclosureTrigger,
  type NotStoredAttachment,
  runningDisclosureResult,
  type UnlistedDay,
} from "./run-result.ts"
import { writeDisclosureRun } from "./runs.ts"
import {
  DOWNLOAD_TIMEOUT,
  type FileOutcome,
  refusalOf,
  storeAttachment,
  storeFailure,
} from "./store-attachment.ts"

type DisclosureRun = Run<DisclosureTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HttpClient.HttpClient

// The most days one run walks back to from the recent ones, beside the begun
// days it takes up without listing. A day of ~200 disclosures waits ~500
// attachments, so the budget stops a run after two or three; the cap bounds a
// run's steps (at most RECENT_DAYS + 31 `list:`, MAX_RECHECK_DAYS `recheck:`,
// 40 `files:`, a `not-stored:` each, and 5 more, against a Workflow's default
// 10,000) where days hold nothing, as before IDX's first disclosure or on a
// holiday. MAX_UNLISTED_DAYS (stuck.ts) is sized for it: raise that with it.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
const MAX_BACKFILL_DAYS = 31

// Attachments one `files:` step stores, FILE_CONCURRENCY at a time.
const FILES_PER_STEP = 25
const FILE_CONCURRENCY = 2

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
// download, and the most after a failed storing. The rest of its budget goes
// to those never tried, so files IDX won't serve, or the bucket won't take,
// don't hold up the walk however many wait.
// Decision: each disclosure run backfills the newest incomplete days with its leftover budget
// (apps/dashboard/docs/adr/0142-disclosure-runs-backfill-the-newest-incomplete-days.md)
export const RETRIES_PER_RUN = Math.floor(FILES_PER_RUN / 4)

// Versions a `list:` step stores at once: each is a check and a put, a
// stored reply's read, or a revision's put and its batch.
const VERSION_CONCURRENCY = 10

// The first day the pass over the older days lists again for revisions:
// IDX's re-listings were first seen in December 2026, and the owner set
// the pass to reach back to April.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const FIRST_RECHECKED_DAY = WibDate.make("2026-04-01")

// The most complete days one run lists again for revisions. Each takes a
// listing in both languages and, for every version stored before
// revisions, ~400 a day, a read of its stored reply, VERSION_CONCURRENCY at
// a time: a few seconds a day. The ~260 days from FIRST_RECHECKED_DAY to
// December 2026 then take ~65 runs, under a day of runs every 15 minutes,
// and a run takes no more than a minute longer.
export const MAX_RECHECK_DAYS = 4

// The most versions a run's `fields` step fills, FIELDS_CONCURRENCY at a
// time: ~8 minutes at STORE_SLOWEST_ANSWER a read and a write, and seconds
// as they usually answer, against ~200 versions a day. The step holds
// FIELDS_CONCURRENCY versions at once, each at most the page it came in
// (MAX_PAGE_BYTES in listing.ts).
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
export const FIELDS_PER_RUN = 250
const FIELDS_CONCURRENCY = 2

// The most versions a run's `categories` step decides again: one read and
// a write of ~90,000-byte chunks, ~110 days of history a run, so a rules
// change reaches the ~270k stored since July 2023 within a day of runs.
// Decision: a disclosure category is decided from its listing alone
// (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
export const CATEGORIES_PER_RUN = 3000

// A `files:` step's timeout: its rounds of FILE_CONCURRENCY downloads in
// turn, each its request and body within DOWNLOAD_TIMEOUT, and its three
// other calls to the stores (stored already, the object there, the index).
// ~66 minutes.
// `plan`, `fields`, `backfill`, `waiting`, a `not-stored:` and `summary` keep the
// runtime's 10 minutes.
const filesStep = Effect.sync((): StepConfig => ({
  timeout:
    Math.ceil(FILES_PER_STEP / FILE_CONCURRENCY) *
    (Duration.toMillis(DOWNLOAD_TIMEOUT) +
      3 * Duration.toMillis(STORE_SLOWEST_ANSWER)),
}))

// A `list:` step's timeout: both languages' MAX_DAY_REQUESTS requests in
// turn, and for each page read, the index's versions of its keys, its
// versions' check and put, their stored replies' reads and their
// revisions' put and batch, each VERSION_CONCURRENCY at a time, then the
// index's insert, the digests' write and the day's record:
// 5 × ceil(size / VERSION_CONCURRENCY) + 4 calls, so at most
// 5 × MAX_DAY_DISCLOSURES / VERSION_CONCURRENCY + 6 a page over the day.
// ~5 hours; a usual day's ~400 versions take ~2 at STORE_SLOWEST_ANSWER, but
// an annual-report deadline a run backfills would take ~18, past the
// runtime's 10: IDX listed 1,773 disclosures in each language on 2024-04-30.
const listStep = Effect.sync((): StepConfig => ({
  timeout:
    DisclosureLanguage.literals.length *
    (MAX_DAY_REQUESTS * Duration.toMillis(IDX_REQUEST_TIMEOUT) +
      (5 * Math.ceil(MAX_DAY_DISCLOSURES / VERSION_CONCURRENCY) +
        6 * MAX_DAY_REQUESTS) *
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

// Fills one version's fields from the bucket, and answers whether it did. A
// read that fails leaves it for the next run.
const fillVersion = Effect.fnUntraced(
  function* (key: DisclosureKey) {
    const stored = yield* (yield* ArchiveBucket).get(
      yield* versionKey(key, "id")
    )
    yield* fillFields(key, yield* storedFields(stored?.body))
    return true
  },
  Effect.catchTag("BucketError", (error) =>
    Effect.as(
      Effect.logWarning(
        "A disclosure version's fields couldn't be read",
        error
      ),
      false
    )
  )
)

// Fills the fields of up to FIELDS_PER_RUN versions stored without them, each
// in a write of its own, so a retry goes on from where its first attempt
// stopped and counts those alone. Answers how many it filled.
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const fillPending = Effect.gen(function* () {
  const keys = yield* pendingFields(FIELDS_PER_RUN)
  const filled = yield* Effect.forEach(keys, fillVersion, {
    concurrency: FIELDS_CONCURRENCY,
  })
  return { filled: filled.filter(Boolean).length }
})

// Decides again the categories of up to CATEGORIES_PER_RUN versions decided
// under older rules, and answers how many.
const recategorize = Effect.gen(function* () {
  const older = yield* olderCategories(CATEGORIES_PER_RUN)
  yield* recordCategories(
    yield* Effect.forEach(older, ({ disclosure, title }) =>
      Effect.map(categoryOf(title), (category) => ({ disclosure, category }))
    )
  )
  return { categorized: older.length }
})

// What a version stored at its key holds: `stored`'s reply, the bucket's
// object there, when the bucket held one, else `version` as IDX listed it.
const contentOf = Effect.fnUntraced(function* (
  language: DisclosureLanguage,
  version: ListedVersion,
  stored: { readonly body: string } | undefined
) {
  return stored === undefined
    ? { paths: version.paths, fields: version.fields, digest: version.digest }
    : yield* storedContent(version.key, language, stored.body)
})

// Stores a version the index lacks as IDX listed it, unless the bucket
// holds it: a stored version is never written again, and its attachments are
// those the bucket's reply lists, however IDX lists it now. So an attempt
// that wrote the object and failed to index it leaves a retry indexing what
// it wrote, and the next listing compares IDX's with it for a revision.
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
    ...(yield* contentOf(language, version, stored)),
  }
})

// The digest and paths of `held`, a version stored before revisions, read
// once from its stored reply; undefined when that can't be read, which
// leaves it for a later listing.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const readDigest = Effect.fnUntraced(
  function* (language: DisclosureLanguage, held: IndexedVersion) {
    const stored = yield* (yield* ArchiveBucket).get(held.objectKey)
    if (stored === undefined) return undefined
    const { digest, paths } = yield* storedContent(
      held.key,
      language,
      stored.body
    )
    return { key: held.key, language, digest, paths } satisfies ReadDigest
  },
  Effect.catchTag(["BucketError", "SchemaError"], (error) =>
    Effect.as(
      Effect.logWarning(
        "A stored disclosure version couldn't be read for its digest",
        error
      ),
      undefined
    )
  )
)

// Stores `version` as the revision after `held`'s, the index's current
// one, at the revision's own key, written only while that holds nothing:
// a retry that finds its first attempt's object indexes what it wrote.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const storeRevision = Effect.fnUntraced(function* (
  language: DisclosureLanguage,
  version: ListedVersion,
  held: IndexedVersion,
  run: RunId
) {
  const bucket = yield* ArchiveBucket
  const revision = Revision.make(held.revision + 1)
  const objectKey = yield* revisionKey(version.key, language, revision)
  const wrote = yield* bucket.putIfAbsent(objectKey, version.reply, {
    contentType: "application/json",
  })
  const stored = wrote ? undefined : yield* bucket.get(objectKey)
  yield* indexRevision(
    {
      key: version.key,
      language,
      day: yield* disclosureDayOf(version.key),
      revision,
      objectKey,
      ...(yield* contentOf(language, version, stored)),
    },
    yield* nowIso,
    run
  )
})

// Compares each of `listed` with `held`, its current revision in the
// index, and stores it as a new revision when its digest is neither the
// current revision's nor an earlier one's: IDX may list a key under two
// days, each differently (ADR 0136). A version stored before revisions has
// its digest read from its stored reply first, so one IDX lists as it was
// stored makes none.
const reviseHeld = Effect.fnUntraced(function* (
  language: DisclosureLanguage,
  listed: ReadonlyArray<ListedVersion>,
  held: ReadonlyMap<DisclosureKey, IndexedVersion>,
  run: RunId
) {
  const pairs = listed.flatMap((version) => {
    const row = held.get(version.key)
    return row === undefined ? [] : [{ version, row }]
  })
  const read = yield* Effect.forEach(
    pairs.filter(({ row }) => row.digest === null),
    ({ row }) => readDigest(language, row),
    { concurrency: VERSION_CONCURRENCY }
  )
  const digests = read.filter((each) => each !== undefined)
  yield* recordDigests(digests)
  const digestOf = new Map(digests.map(({ key, digest }) => [key, digest]))
  const changed = pairs.filter(({ version, row }) => {
    const digest = row.digest ?? digestOf.get(row.key)
    return (
      digest !== undefined &&
      digest !== version.digest &&
      !row.earlier.includes(version.digest)
    )
  })
  yield* Effect.forEach(
    changed,
    ({ version, row }) => storeRevision(language, version, row, run),
    { concurrency: VERSION_CONCURRENCY, discard: true }
  )
})

// The first of each key's versions on a page: IDX's English listing
// repeats a reply several times in a row.
const firstOfEach = Effect.fnUntraced(function* (
  versions: ReadonlyArray<ListedVersion>
) {
  const first = new Map<DisclosureKey, ListedVersion>()
  for (const version of versions)
    if (!first.has(version.key)) first.set(version.key, version)
  return [...first.values()]
})

// Lists `day` in both languages, and stores each version the index lacks,
// indexing it as `run`'s and its attachments to be stored, and each the
// index holds that IDX now lists as another revision, compared by key
// whatever day it is of. What it stores comes from the index, so a retry
// that finds its first attempt's versions and revisions stores none again.
// It counts the entries the listing skipped, and keeps why for the first
// MAX_NOT_STORED_SHOWN; none of them waits, or fails the run.
// Decision: a malformed disclosure entry is skipped, not failed
// (apps/dashboard/docs/adr/0140-a-malformed-disclosure-entry-is-skipped-not-failed.md)
//
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const listVersions = Effect.fnUntraced(function* (day: WibDate, run: RunId) {
  let entriesSkipped = 0
  const skipped: Array<string> = []
  for (const language of DisclosureLanguage.literals)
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
        const listed = yield* firstOfEach(versions)
        const held = yield* indexedVersions(
          listed.map(({ key }) => key),
          language
        )
        const stored = yield* Effect.forEach(
          listed.filter(({ key }) => !held.has(key)),
          (version) => storeVersion(language, version),
          { concurrency: VERSION_CONCURRENCY }
        )
        yield* indexVersions(stored, yield* nowIso, run)
        yield* reviseHeld(language, listed, held, run)
      })
    )
  return { entriesSkipped, skipped }
})

// A `list:` step: lists `day`, records it listed, and counts what it added
// and what of the day waits.
const listDay = Effect.fnUntraced(function* (day: WibDate, run: RunId) {
  const listed = yield* listVersions(day, run)
  yield* recordDayListed(day, yield* nowIso)
  return {
    ...listed,
    versionsAdded: yield* versionsIndexedBy(day, run),
    waiting: yield* waitingCount([day]),
  }
})

// A `recheck:` step: lists `day`, a complete day no run has listed for
// revisions, and records it so. What its listing skips was counted when
// the day was first listed, so it neither counts again nor makes the run
// partial; the attachments it indexes reopen their days, which the
// backfill of the runs after takes up.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const recheckDay = Effect.fnUntraced(function* (day: WibDate, run: RunId) {
  yield* listVersions(day, run)
  yield* recordRevisionsChecked(day, yield* nowIso)
  return { versionsAdded: yield* versionsIndexedBy(day, run) }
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

// How many of `failed` the run tries again, with `left` of each share.
const retriedOf = (failed: Failed, left: Failed) =>
  Effect.succeed<Failed>({
    downloads: Math.min(failed.downloads, left.downloads),
    storings: Math.min(failed.storings, left.storings),
  })

const NONE_FAILED: Failed = { downloads: 0, storings: 0 }

// The begun days among `rows` the run takes up, newest first, until their
// waiting attachments fill `budget`. Those of each failure count up to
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
  let retries: Failed = {
    downloads: RETRIES_PER_RUN,
    storings: RETRIES_PER_RUN,
  }
  for (const row of [...rows].reverse()) {
    if (left <= 0) break
    if (!(yield* isBegun(row))) continue
    const before = failed.get(row.day) ?? NONE_FAILED
    const retried = yield* retriedOf(before, retries)
    const waiting =
      row.waiting -
      (before.downloads - retried.downloads) -
      (before.storings - retried.storings)
    if (waiting === 0) continue
    days.push({ day: row.day, listed: true, waiting })
    retries = {
      downloads: retries.downloads - retried.downloads,
      storings: retries.storings - retried.storings,
    }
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

// How many attachments of the run's recent days wait, the days older than
// them that aren't complete, in the order the run takes them up: those begun,
// then those it walks back to, and the complete days it may list again for
// revisions.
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
    unchecked: yield* uncheckedDays(
      FIRST_RECHECKED_DAY,
      before,
      MAX_RECHECK_DAYS
    ),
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

// Why an attachment couldn't be stored. A store's own error has no message,
// and the runtime keeps no more than the message of a step's error.
class AttachmentNotStored extends Schema.TaggedError<AttachmentNotStored>()(
  "AttachmentNotStored",
  { message: Schema.String, cause: Schema.Defect() }
) {}

// Stores `attachment`, and records that the bucket refused it: here, as the
// step's failure doesn't say which attachment it was for. An attempt that
// stores the file clears it again.
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
const storeFile = Effect.fnUntraced(function* (attachment: WaitingAttachment) {
  return yield* storeAttachment(attachment).pipe(
    Effect.catchTag("BucketError", (error) =>
      Effect.gen(function* () {
        const message = yield* refusalOf(error)
        yield* markStorageFailed(attachment, yield* nowIso, message)
        return yield* new AttachmentNotStored({ message, cause: error.cause })
      })
    ),
    Effect.catchTag("ArchiveDbError", ({ cause }) =>
      Effect.flatMap(storeFailure("ArchiveDb", cause), (message) =>
        Effect.fail(new AttachmentNotStored({ message, cause }))
      )
    )
  )
})

const storeFiles = Effect.fnUntraced(function* (
  attachments: ReadonlyArray<WaitingAttachment>
) {
  return yield* Effect.forEach(attachments, storeFile, {
    concurrency: FILE_CONCURRENCY,
  })
})

// Records the failure of a `files:` step past its retries on those of `batch`
// that nothing explains: files the step never reached, or that failed it
// other than by the bucket refusing them, which `storeFile` records.
// Decision: a storage failure is recorded apart and never makes an attachment unavailable
// (apps/dashboard/docs/adr/0157-a-storage-failure-never-makes-an-attachment-unavailable.md)
const recordNotStored = Effect.fnUntraced(function* (
  batch: ReadonlyArray<WaitingAttachment>,
  message: string
) {
  yield* markStepNotStored(batch, yield* nowIso, yield* runError(message))
  return batch.length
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
    const step = start / FILES_PER_STEP
    const outcomes = yield* steps
      .do(`files:${step}`, storeFiles(batch), config)
      .pipe(
        // Its stores failed past their retries: none of its attachments
        // counts as stored by this run, and each waits for a later one. The run
        // goes on when that can't be recorded either.
        Effect.catchTag("StepFailed", ({ message }) =>
          steps.do(`not-stored:${step}`, recordNotStored(batch, message)).pipe(
            Effect.ignore,
            Effect.as(
              batch.map((attachment): FileOutcome => ({
                stored: false,
                attachment,
                message,
              }))
            )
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
  | "fieldsFilled"
  | "versionsAdded"
  | "revisionsAdded"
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
    revisionsAdded: yield* revisionsAddedBy(run.id),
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
    revisionsAdded: yield* revisionsAddedBy(run.id),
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
  const { filled } = yield* steps
    .do("fields", fillPending)
    .pipe(
      Effect.catchTag("StepFailed", (error) =>
        Effect.as(
          Effect.logWarning(
            "The fields step of a disclosure run failed",
            error
          ),
          { filled: 0 }
        )
      )
    )
  // What it leaves on older rules, the next run takes up.
  yield* steps
    .do("categories", recategorize)
    .pipe(
      Effect.catchTag("StepFailed", (error) =>
        Effect.logWarning(
          "The categories step of a disclosure run failed",
          error
        )
      )
    )
  const backfillDays: Array<WibDate> = []
  const unlistedDays: Array<UnlistedDay> = []
  const skipped: Array<string> = []
  const notStored: Array<NotStoredAttachment> = []
  const progress = {
    days,
    backfillDays,
    unlistedDays,
    fieldsFilled: filled,
    versionsAdded: 0,
    revisionsAdded: 0,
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
  // What the backfill leaves of it lists complete days again for
  // revisions, once each. One that can't be listed is left for the next
  // run, and fails nothing.
  // Decision: a disclosure version keeps every revision IDX lists
  // (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
  if (budget > 0)
    for (const day of older.unchecked)
      progress.versionsAdded += yield* steps
        .do(`recheck:${day}`, recheckDay(day, run.id), listConfig)
        .pipe(
          Effect.map(({ versionsAdded }) => versionsAdded),
          Effect.catchTag("StepFailed", (error) =>
            Effect.as(
              Effect.logWarning(
                "A disclosure run couldn't list a day again for revisions",
                error
              ),
              0
            )
          )
        )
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
