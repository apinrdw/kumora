// What the shareholding archive holds, for the admin page (spec
// apinrdw/kumora#303, "The admin page", and #824), from the report index
// (report-index.ts), as a part of the admin page's ArchiveDb batch.
import { Effect, Schema } from "effect"

import { mapRead } from "../archive/page-read.ts"
import { PARSED_KINDS, type ParsedKind } from "./kind.ts"
import { shareholdingIndex } from "./report-index.ts"

const KindHeld = Schema.Struct({
  // Report dates held, each once however many versions it has.
  dates: Schema.Number,
  // The newest of them, YYYY-MM-DD, null when none is held.
  newest: Schema.NullOr(Schema.String),
})

const ArchiveTotals = Schema.Struct({
  kinds: Schema.Record(Schema.Literals(PARSED_KINDS), KindHeld),
  // Stored files of every kind, each version of a report counted.
  reports: Schema.Number,
  // Those of them under `other`.
  other: Schema.Number,
  // Every object under reports/: the files and their records.
  bytes: Schema.Number,
})
export type ArchiveTotals = typeof ArchiveTotals.Type

export const archiveTotals = mapRead(
  shareholdingIndex.kindTotals,
  Effect.fnUntraced(function* (indexed) {
    const held = (kind: ParsedKind) => {
      const row = indexed.find((each) => each.kind === kind)
      return { dates: row?.dates ?? 0, newest: row?.newest ?? null }
    }
    return ArchiveTotals.make({
      kinds: {
        "above-5": held("above-5"),
        "above-1": held("above-1"),
        "investor-type": held("investor-type"),
        "investor-classification": held("investor-classification"),
      },
      reports: indexed.reduce((sum, { files }) => sum + files, 0),
      other: indexed.find(({ kind }) => kind === "other")?.files ?? 0,
      bytes: indexed.reduce((sum, { bytes }) => sum + bytes, 0),
    })
  })
)
