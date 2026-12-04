// A company's lists in ArchiveDb (archive-migrations/0009_profile_snapshot.sql).
import { StockCode } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { sha256Hex } from "../archive/hash.ts"
import type { RunId } from "../archive/run.ts"
import { decodeRows, type Statement } from "../d1.ts"
import type { ProfileRows } from "./profile.ts"
import { ProfileList } from "./run-result.ts"

// What a run counts for a company it read.
interface StoredProfile {
  readonly _tag: "Stored"
  readonly changed: boolean
  readonly kept: ReadonlyArray<ProfileList>
}

// A list's newest version. SQLite takes the other columns from the row that
// max() picks.
const NEWEST =
  "SELECT list, digest, max(first_seen_at) AS first_seen_at " +
  "FROM profile_list WHERE stock_code = ? GROUP BY list"

const decodeNewest = decodeRows(
  Schema.Struct({
    list: ProfileList,
    digest: Schema.String,
    first_seen_at: Schema.String,
  })
)

// The same rows in another order are the same list: IDX promises none.
const digestOf = (rows: ProfileRows) =>
  sha256Hex(
    new TextEncoder().encode(
      JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())
    )
  )

// Stores what `run` read of `code`, in one batch: a list whose digest is its
// newest version's moves that version's last_seen_at on, an empty one whose
// digest differs, so the newest has rows, leaves it as it is, and any other
// is a new version.
// Decision: a snapshot stores a profile's lists on change, without contact fields
// (apps/dashboard/docs/adr/0152-a-profile-snapshot-is-stored-on-change-without-contact-fields.md)
export const storeProfile = Effect.fnUntraced(function* (
  run: RunId,
  code: StockCode,
  lists: ReadonlyArray<readonly [ProfileList, ProfileRows]>
) {
  const db = yield* ArchiveDb
  const seenAt = DateTime.formatIso(yield* DateTime.now)
  const [rows = []] = yield* db.batch([{ sql: NEWEST, params: [code] }])
  const newest = new Map(
    (yield* decodeNewest(rows)).map((version) => [version.list, version])
  )
  const statements: Array<Statement> = []
  const kept: Array<ProfileList> = []
  let changed = false
  for (const [list, listed] of lists) {
    const held = newest.get(list)
    const digest = yield* digestOf(listed)
    if (held?.digest === digest)
      statements.push({
        sql:
          "UPDATE profile_list SET last_seen_at = ? " +
          "WHERE stock_code = ? AND list = ? AND first_seen_at = ?",
        params: [seenAt, code, list, held.first_seen_at],
      })
    else if (held !== undefined && listed.length === 0) kept.push(list)
    else {
      changed = true
      statements.push({
        sql:
          "INSERT INTO profile_list (stock_code, list, first_seen_at, " +
          "last_seen_at, digest, rows) VALUES (?, ?, ?, ?, ?, ?)",
        params: [code, list, seenAt, seenAt, digest, JSON.stringify(listed)],
      })
    }
  }
  yield* db.batch([
    ...statements,
    {
      sql:
        "INSERT OR REPLACE INTO profile_read " +
        "(stock_code, run_id, read_at, changed, kept) VALUES (?, ?, ?, ?, ?)",
      params: [code, run, seenAt, changed ? 1 : 0, JSON.stringify(kept)],
    },
  ])
  const stored: StoredProfile = { _tag: "Stored", changed, kept }
  return stored
})

const decodeReads = decodeRows(
  Schema.Struct({
    stock_code: StockCode,
    changed: Schema.Number,
    kept: Schema.fromJsonString(Schema.Array(ProfileList)),
  })
)

// Of `codes`, those `run` has read already, with what it counts for each.
export const readByRun = Effect.fnUntraced(function* (
  run: RunId,
  codes: ReadonlyArray<StockCode>
) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT stock_code, changed, kept FROM profile_read " +
        "WHERE run_id = ? AND stock_code IN (SELECT value FROM json_each(?))",
      params: [run, JSON.stringify(codes)],
    },
  ])
  return new Map(
    (yield* decodeReads(rows)).map(
      ({ stock_code, changed, kept }): [StockCode, StoredProfile] => [
        stock_code,
        { _tag: "Stored", changed: changed === 1, kept },
      ]
    )
  )
})
