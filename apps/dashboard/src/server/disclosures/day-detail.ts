// One disclosure day in full, for the admin page: its state, how many
// disclosures and attachments of it the archive holds, and the attachments
// it waits for or lacks (spec apinrdw/kumora#854, ticket #855).
import { WibDate, wibDateAt } from "@workspace/relay"
import { type DateTime, Effect, Option, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows, type Statement } from "../d1.ts"
import {
  DisclosureCoverageState,
  dayStateOf,
  recentFromOn,
} from "./coverage.ts"
import { dayAfter, FIRST_DISCLOSURE_DAY } from "./disclosure-day.ts"
import { WAITING } from "./disclosure-index.ts"
import { DisclosureKey } from "./key.ts"

// The most waiting and the most unavailable attachments a day's detail
// lists; it counts them all.
export const MAX_DAY_PATHS = 50

// The most bytes a day's detail may take as JSON: each attachment's key,
// path and errors at their longest, ~2,900 bytes a waiting one and ~1,750 an
// unavailable one, ~235 KB in all.
export const MAX_DAY_BYTES = 256 * 1024

const WaitingDetail = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  // An ISO instant, and the last failure's message; null before any.
  firstFailedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  // The same of storing it, which fails apart from downloading it.
  storageFirstFailedAt: Schema.NullOr(Schema.String),
  storageError: Schema.NullOr(Schema.String),
})

const UnavailableDetail = Schema.Struct({
  disclosure: DisclosureKey,
  path: Schema.String,
  // An ISO instant.
  unavailableAt: Schema.String,
  lastError: Schema.String,
})

const DisclosureDayDetail = Schema.Struct({
  date: WibDate,
  state: DisclosureCoverageState,
  // Disclosures of the day the archive holds a version of.
  disclosures: Schema.Number,
  // Its attachments stored, waiting and unavailable.
  stored: Schema.Number,
  waiting: Schema.Number,
  unavailable: Schema.Number,
  // ISO instants; null before a run listed it, and while it isn't complete.
  listedAt: Schema.NullOr(Schema.String),
  completeAt: Schema.NullOr(Schema.String),
  // At most MAX_DAY_PATHS each: those that failed first, longest ago first,
  // and the newest unavailable first.
  waitingAttachments: Schema.Array(WaitingDetail),
  unavailableAttachments: Schema.Array(UnavailableDetail),
})
export type DisclosureDayDetail = typeof DisclosureDayDetail.Type

// The attachments of one day, by the first eight digits of their key, which
// are its publish date: the table's primary key starts with it, and no index
// covers the ~600k stored attachments by day.
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
const OF_DAY = "disclosure_key >= ? AND disclosure_key < ?"

// When downloading or storing a waiting attachment first failed, whichever
// came first; null before either. Both are formatIso's, so they compare as
// strings.
const FIRST_FAILURE =
  "MIN(COALESCE(first_failed_at, storage_first_failed_at), " +
  "COALESCE(storage_first_failed_at, first_failed_at))"

const dayStatements = Effect.fnUntraced(function* (day: WibDate) {
  const compact = (date: WibDate) => date.replaceAll("-", "")
  const ofDay = [compact(day), compact(yield* dayAfter(day))]
  return [
    {
      sql: "SELECT listed_at, complete_at FROM disclosure_day WHERE day = ?",
      params: [day],
    },
    {
      sql:
        "SELECT COUNT(DISTINCT disclosure_key) AS disclosures " +
        "FROM disclosure_version WHERE day = ?",
      params: [day],
    },
    {
      sql:
        "SELECT COUNT(stored_at) AS stored, " +
        `COUNT(CASE WHEN ${WAITING} THEN 1 END) AS waiting, ` +
        "COUNT(unavailable_at) AS unavailable " +
        `FROM disclosure_attachment WHERE ${OF_DAY}`,
      params: ofDay,
    },
    {
      sql:
        "SELECT disclosure_key AS disclosure, path, " +
        "first_failed_at AS firstFailedAt, last_error AS lastError, " +
        "storage_first_failed_at AS storageFirstFailedAt, " +
        "storage_error AS storageError " +
        `FROM disclosure_attachment WHERE day = ? AND ${WAITING} ` +
        `ORDER BY ${FIRST_FAILURE} IS NULL, ${FIRST_FAILURE}, ` +
        "disclosure_key DESC, path LIMIT ?",
      params: [day, MAX_DAY_PATHS],
    },
    {
      sql:
        "SELECT disclosure_key AS disclosure, path, " +
        "unavailable_at AS unavailableAt, last_error AS lastError " +
        `FROM disclosure_attachment WHERE ${OF_DAY} ` +
        "AND unavailable_at IS NOT NULL " +
        "ORDER BY unavailable_at DESC, disclosure_key, path LIMIT ?",
      params: [...ofDay, MAX_DAY_PATHS],
    },
  ] satisfies ReadonlyArray<Statement>
})

const decodeDay = decodeRows(
  Schema.Struct({
    listed_at: Schema.String,
    complete_at: Schema.NullOr(Schema.String),
  })
)
const decodeVersions = decodeRows(Schema.Struct({ disclosures: Schema.Number }))
const decodeAttachments = decodeRows(
  Schema.Struct({
    stored: Schema.Number,
    waiting: Schema.Number,
    unavailable: Schema.Number,
  })
)
const decodeWaiting = decodeRows(WaitingDetail)
const decodeUnavailable = decodeRows(UnavailableDetail)

// `day` as the archive holds it at `now`; none when it is before IDX's first
// disclosure day or after today in WIB.
export const disclosureDayDetail = Effect.fn("disclosureDayDetail")(function* (
  day: WibDate,
  now: DateTime.DateTime
) {
  const today = yield* wibDateAt(now)
  if (day < FIRST_DISCLOSURE_DAY || day > today) return Option.none()
  const [
    days = [],
    versions = [],
    counts = [],
    waiting = [],
    unavailable = [],
  ] = yield* (yield* ArchiveDb).batch(yield* dayStatements(day))
  const [row] = yield* decodeDay(days)
  const [held] = yield* decodeVersions(versions)
  const [attachments] = yield* decodeAttachments(counts)
  return Option.some(
    DisclosureDayDetail.make({
      date: day,
      state: yield* dayStateOf(day, row, yield* recentFromOn(today)),
      disclosures: held?.disclosures ?? 0,
      stored: attachments?.stored ?? 0,
      waiting: attachments?.waiting ?? 0,
      unavailable: attachments?.unavailable ?? 0,
      listedAt: row?.listed_at ?? null,
      completeAt: row?.complete_at ?? null,
      waitingAttachments: yield* decodeWaiting(waiting),
      unavailableAttachments: yield* decodeUnavailable(unavailable),
    })
  )
})
