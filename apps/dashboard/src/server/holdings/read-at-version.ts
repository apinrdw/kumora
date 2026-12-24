// Of a page of disclosures a parse run plans over, those a read at a parser
// version has read: the register-report and ownership-change parse runs keep
// a read row per disclosure in HoldingsDb, `table`, with its parser version
// and the SHA-256 of the main file it read.
import { Effect, Schema } from "effect"

import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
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

// Whether `disclosure`, whose current main file is `file`, is read: it has
// a read, and that read's file and `file` aren't both known and apart. A
// re-list over the same bytes names the same file, and a read recorded
// before reads named theirs is never read again for it.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const isRead = Effect.fnUntraced(function* (
  reads: ReadonlyMap<DisclosureKey, string | null>,
  disclosure: DisclosureKey,
  file: string | null
) {
  const read = reads.get(disclosure)
  return read !== undefined && (read === null || file === null || read === file)
})
