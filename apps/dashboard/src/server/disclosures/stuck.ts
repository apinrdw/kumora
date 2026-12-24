// What is stuck of each disclosure day (GLOSSARY.md): its attachments that
// failed to be downloaded or stored for STUCK_AFTER and still wait, and, of an
// older day, its listing (spec apinrdw/kumora#854, "Disclosure status").
import { WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Duration, Effect, flow, Schema, Struct } from "effect"

import type { PageRead, Rows } from "../archive/page-read.ts"
import { kindParams, OF_KIND } from "../archive/run-rows.ts"
import { importedKind } from "../archive/run-import.ts"
import { decodeRows, type Statement } from "../d1.ts"
import { recentFromOn, UNAVAILABLE_AFTER } from "./disclosure-day.ts"
import { FIRST_FAILURE, NOT_FOUND, WAITING } from "./disclosure-index.ts"
import { DisclosureKey } from "./key.ts"
import { DISCLOSURE_RUNS, keptFrom } from "./runs.ts"

// How long a failure lasts before what failed is stuck.
const STUCK_AFTER = Duration.hours(24)

// The most days with stuck attachments that a read answers, newest first. A
// run goes on past the days whose files keep failing (ADR 0142), and one file
// of ~550 does, ~1,100 over the history, so most of its days may have one.
export const MAX_STUCK_DAYS = 1000

// The most days whose listing is stuck that a read answers, newest first. A run
// names at most the MAX_BACKFILL_DAYS older days it walks back to
// (archive-run.ts): this stays above that.
export const MAX_UNLISTED_DAYS = 50

// The most stuck attachments a page names: of each day, and in all. Their
// days count them all.
const MAX_PATHS_A_DAY = 5
const MAX_PATHS = 50

// The most bytes they may take as JSON in the admin page's load, with their
// days: each attachment's key, path and both errors at their longest, ~2,750
// bytes, and each day ~210, ~350 KB in all.
export const MAX_STUCK_BYTES = 512 * 1024

const StuckAttachment = Schema.Struct({
  day: WibDate,
  disclosure: DisclosureKey,
  path: Schema.String,
  // The last failure's message of each kind; null without one.
  lastError: Schema.NullOr(Schema.String),
  storageError: Schema.NullOr(Schema.String),
})
export type StuckAttachment = typeof StuckAttachment.Type

const StuckAttachments = Schema.Struct({
  day: WibDate,
  total: Schema.Number,
  // ISO instants: the first failure of any of them, and the first download
  // that failed for STUCK_AFTER, null without one.
  since: Schema.String,
  downloadSince: Schema.NullOr(Schema.String),
  // Those whose download failed for STUCK_AFTER.
  downloads: Schema.Number,
})

// When runs couldn't list a day.
export const UnlistedSince = Schema.Struct({
  // ISO instants: the starts of the first and the last run kept that named it.
  // No first when that run is of the first day kept: earlier runs may have
  // named it too, and it would be a day later each day.
  since: Schema.NullOr(Schema.String),
  last: Schema.String,
  // Whole days since the first run kept that named it.
  days: Schema.Number,
  // The last run's message.
  message: Schema.String,
})

const UnlistedDay = UnlistedSince.mapFields(
  flow(
    Struct.omit(["days"]),
    Struct.assign({ day: WibDate, since: Schema.String })
  )
)

export interface StuckDay {
  readonly day: WibDate
  readonly attachments: {
    readonly total: number
    readonly downloads: number
    // ISO instants: the first failure, and when the first attachment whose
    // download is stuck may become unavailable; null without one.
    readonly since: string
    readonly unavailableFrom: string | null
  } | null
  readonly unlisted: typeof UnlistedSince.Type | null
}

export const stuckBefore = (now: DateTime.DateTime) =>
  DateTime.formatIso(DateTime.subtractDuration(now, STUCK_AFTER))

// A download that first failed at `?1` or before, unless IDX last answered
// that the file is not found.
// Decision: a not found attachment never asks for attention
// (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md)
const DOWNLOAD_STUCK = `first_failed_at <= ?1 AND last_status IS NOT ${NOT_FOUND}`

// A waiting attachment whose download or storing failed first at `?1` or
// before: stuck, at `?1` stuckBefore's.
export const STUCK = `(${DOWNLOAD_STUCK}) OR storage_first_failed_at <= ?1`

// The waiting attachments that are stuck. Every read of them names the
// index of the waiting ones: a few thousand rows at most, as a run lists no
// older day past its budget, where SQLite might choose to scan the ~600k
// others.
const FROM_STUCK =
  "FROM disclosure_attachment INDEXED BY disclosure_attachment_waiting " +
  `WHERE ${WAITING} AND (${STUCK})`

// Of every day, or of `day` alone.
const attachmentsStatement = (before: string, day?: WibDate): Statement => ({
  sql:
    `SELECT day, COUNT(*) AS total, MIN(${FIRST_FAILURE}) AS since, ` +
    `MIN(first_failed_at) FILTER (WHERE ${DOWNLOAD_STUCK}) AS downloadSince, ` +
    `COUNT(*) FILTER (WHERE ${DOWNLOAD_STUCK}) AS downloads ` +
    `${FROM_STUCK}${day === undefined ? "" : " AND day = ?3"} GROUP BY day ` +
    "ORDER BY day DESC LIMIT ?2",
  params: [before, MAX_STUCK_DAYS, ...(day === undefined ? [] : [day])],
})

// The first run that may name ?7 as not listed, if it isn't complete: those
// after its last listing. A complete day is never listed again, so no run is.
const SINCE_LISTED =
  "COALESCE((SELECT CASE WHEN complete_at IS NULL " +
  "THEN unixepoch(listed_at) * 1000 ELSE 9e15 END " +
  "FROM disclosure_day WHERE day = ?7), 0)"

// The older days that runs kept (keptFrom) named as not listed, the first and
// the last of them STUCK_AFTER apart or more, since a run last listed the day.
// A complete run names none, so only the others' records are opened. The day
// and message of each are cut in ArchiveDb. With `day`, that day alone, from
// the runs that may name it. Measured on 1 December 2026 over 30 days of a run
// every 15 minutes in workerd: 4,246 rows read in 4 ms where one run in ten
// names a day, and 16,976 in 13 ms where each does.
// Decision: ArchiveDb is the source of truth for runs
// (apps/dashboard/docs/adr/0128-archivedb-is-the-source-of-truth-for-runs.md)
const unlistedStatement = (
  recentFrom: WibDate,
  sinceMs: number,
  day?: WibDate
): Statement => ({
  sql:
    "WITH named AS (SELECT u.value ->> 'day' AS day, " +
    "u.value ->> 'message' AS message, started_at AS ms, " +
    "record ->> 'startedAt' AS at FROM run, " +
    `json_each(record, '$.unlistedDays') AS u WHERE ${OF_KIND} ` +
    "AND outcome <> 'complete' " +
    (day === undefined
      ? "AND started_at >= ?3), "
      : `AND started_at >= MAX(?3, ${SINCE_LISTED}) ` +
        "AND u.value ->> 'day' = ?7), ") +
    "since AS (SELECT n.*, MIN(n.ms) OVER (PARTITION BY n.day) AS firstMs, " +
    "MIN(n.at) OVER (PARTITION BY n.day) AS since FROM named AS n " +
    "LEFT JOIN disclosure_day AS d ON d.day = n.day " +
    "WHERE n.day < ?4 AND (d.listed_at IS NULL OR n.at > d.listed_at)) " +
    // With MAX alone, SQLite takes the other columns from its row.
    "SELECT day, since, at AS last, message, MAX(ms) AS lastMs FROM since " +
    "GROUP BY day HAVING lastMs - firstMs >= ?5 ORDER BY day DESC LIMIT ?6",
  params: [
    ...kindParams(DISCLOSURE_RUNS),
    sinceMs,
    recentFrom,
    Duration.toMillis(STUCK_AFTER),
    MAX_UNLISTED_DAYS,
    ...(day === undefined ? [] : [day]),
  ],
})

const decodeAttachments = decodeRows(StuckAttachments)
const decodeUnlisted = decodeRows(UnlistedDay)
const decodePaths = decodeRows(StuckAttachment)

const attachmentsOf = Effect.fnUntraced(function* ({
  total,
  downloads,
  since,
  downloadSince,
}: typeof StuckAttachments.Type) {
  return {
    total,
    downloads,
    since,
    unavailableFrom:
      downloadSince === null
        ? null
        : DateTime.formatIso(
            DateTime.addDuration(
              DateTime.makeUnsafe(downloadSince),
              UNAVAILABLE_AFTER
            )
          ),
  }
})

const unlistedOf = Effect.fnUntraced(function* (
  { since, last, message }: typeof UnlistedDay.Type,
  now: DateTime.Utc
): Effect.fn.Return<typeof UnlistedSince.Type> {
  const first = DateTime.makeUnsafe(since)
  const firstKeptDay = DateTime.add(yield* keptFrom(now), { days: 1 })
  return {
    since: DateTime.isLessThan(first, firstKeptDay) ? null : since,
    last,
    days: Math.floor(Duration.toDays(DateTime.distance(first, now))),
    message,
  }
})

const stuckDaysOf = Effect.fnUntraced(function* (
  attachmentRows: Rows,
  unlistedRows: Rows,
  now: DateTime.Utc
) {
  const days = new Map<WibDate, StuckDay>()
  for (const { day, ...row } of yield* decodeAttachments(attachmentRows))
    days.set(day, {
      day,
      attachments: yield* attachmentsOf({ day, ...row }),
      unlisted: null,
    })
  for (const row of yield* decodeUnlisted(unlistedRows))
    days.set(row.day, {
      day: row.day,
      attachments: days.get(row.day)?.attachments ?? null,
      unlisted: yield* unlistedOf(row, now),
    })
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1))
})

// The recent days' first, and the start of the first run judged, epoch ms.
const judgedFrom = Effect.fnUntraced(function* (now: DateTime.Utc) {
  return {
    recentFrom: yield* recentFromOn(yield* wibDateAt(now)),
    sinceMs: DateTime.toEpochMillis(yield* keptFrom(now)),
  }
})

// What is stuck of `day` at `now`, if anything is, as a part of a read. Every
// run lists a recent day again, so no run is read for one.
export const stuckDay = Effect.fnUntraced(function* (
  day: WibDate,
  now: DateTime.Utc
) {
  const { recentFrom, sinceMs } = yield* judgedFrom(now)
  return {
    kinds: [],
    statements: [
      attachmentsStatement(stuckBefore(now), day),
      ...(day < recentFrom
        ? [unlistedStatement(recentFrom, sinceMs, day)]
        : []),
    ],
    read: ([attachments = [], unlisted = []]: ReadonlyArray<Rows>) =>
      Effect.map(stuckDaysOf(attachments, unlisted, now), ([stuck]) => stuck),
  }
})

// The days with anything stuck at `now`, newest first, as a part of a read.
export const stuckDays = Effect.fnUntraced(function* (now: DateTime.Utc) {
  const { recentFrom, sinceMs } = yield* judgedFrom(now)
  return {
    kinds: [importedKind(DISCLOSURE_RUNS)],
    statements: [
      attachmentsStatement(stuckBefore(now)),
      unlistedStatement(recentFrom, sinceMs),
    ],
    read: ([attachments = [], unlisted = []]: ReadonlyArray<Rows>) =>
      stuckDaysOf(attachments, unlisted, now),
  }
})

// The stuck attachments the admin page names: of the newest days, those that
// failed first.
export const stuckPaths = (now: DateTime.Utc) =>
  ({
    kinds: [],
    statements: [
      {
        sql:
          "SELECT day, disclosure, path, lastError, storageError FROM (" +
          "SELECT day, disclosure_key AS disclosure, path, " +
          "last_error AS lastError, storage_error AS storageError, " +
          `ROW_NUMBER() OVER (PARTITION BY day ORDER BY ${FIRST_FAILURE}, ` +
          `disclosure_key, path) AS nth ${FROM_STUCK}) ` +
          "WHERE nth <= ?2 ORDER BY day DESC, nth LIMIT ?3",
        params: [stuckBefore(now), MAX_PATHS_A_DAY, MAX_PATHS],
      },
    ],
    read: ([rows = []]) => decodePaths(rows),
  }) satisfies PageRead<ReadonlyArray<StuckAttachment>>
