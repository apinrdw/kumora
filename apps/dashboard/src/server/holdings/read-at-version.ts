// Of a page of disclosures a parse run plans over, those a read at a parser
// version has read: the register-report and ownership-change parse runs keep
// a read row per disclosure in HoldingsDb, `table`, with its parser version
// and the SHA-256 of the main file it read.
import { Effect, Schema } from "effect"

import { decodeRows } from "../d1.ts"
import { DisclosureKey, type Revision } from "../disclosures/key.ts"
import { HoldingsDb } from "./db.ts"

// The file each of a page's disclosures was read from, by its key, for
// those read at the version: null for a read recorded before reads named
// it, or of a file whose SHA-256 wasn't known.
export const readAtVersion = (
  table: "register_report_read" | "ownership_change_read",
  version: number | string
) =>
  Effect.fnUntraced(function* (disclosures: ReadonlyArray<DisclosureKey>) {
    const [rows = []] = yield* (yield* HoldingsDb).batch([
      {
        sql:
          `SELECT disclosure_key, file_sha256 FROM ${table} WHERE ` +
          "disclosure_key IN (SELECT value FROM json_each(?)) " +
          "AND parser_version = ?",
        params: [JSON.stringify(disclosures), version],
      },
    ])
    const reads = yield* decodeRows(
      Schema.Struct({
        disclosure_key: DisclosureKey,
        file_sha256: Schema.NullOr(Schema.String),
      })
    )(rows)
    return new Map(
      reads.map(({ disclosure_key, file_sha256 }) => [
        disclosure_key,
        file_sha256,
      ])
    )
  })

// A candidate a parse run plans over: its disclosure, the SHA-256 of its
// current main file, null when that isn't known, and the revision of its
// Indonesian version.
export interface ReadCandidate {
  readonly disclosure: DisclosureKey
  readonly file: string | null
  readonly revision: Revision
}

// Whether `candidate` is read: it has a read, and that read's file is its
// current main file, or either isn't known. A re-list over the same bytes
// names the same file. A read recorded before reads named their file counts
// as read until its disclosure is revised and the revision's main file is
// known, so one revised since is read once more and one never revised never.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const isRead = Effect.fnUntraced(function* (
  reads: ReadonlyMap<DisclosureKey, string | null>,
  { disclosure, file, revision }: ReadCandidate
) {
  const read = reads.get(disclosure)
  if (read === undefined) return false
  if (file === null || read === file) return true
  return read === null && revision === 1
})
