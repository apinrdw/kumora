// The ownership-change coverage: of the ownership changes, how many
// the current parser version parsed, failed or hasn't read yet, and which
// don't add up or failed. Waiting is every ownership change the disclosure
// index counts, less those read: one still on older rules waits too.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The most disclosures each list holds, newest first.
const MAX_LISTED = 50

const Listed = Schema.Struct({
  disclosure: DisclosureKey,
  stockCode: Schema.NullOr(StockCode),
})

const Failed = Schema.Struct({
  ...Listed.fields,
  message: Schema.String,
})

const OwnershipChangeCoverage = Schema.Struct({
  parserVersion: Schema.String,
  // Parsed, those that don't add up among them: the newest listed, and all
  // counted.
  parsed: Schema.Number,
  notAddingUp: Schema.Array(Listed),
  notAddingUpCount: Schema.Number,
  failed: Schema.Array(Failed),
  failedCount: Schema.Number,
  waiting: Schema.Number,
})
export type OwnershipChangeCoverage = typeof OwnershipChangeCoverage.Type

const Count = Schema.Struct({ outcome: Schema.String, reads: Schema.Number })

export const ownershipChangeCoverage = Effect.gen(function* () {
  const [counts = [], notAddingUp = [], failed = [], notAddingUpCount = []] =
    yield* (yield* HoldingsDb).batch([
      {
        sql:
          "SELECT outcome, COUNT(*) AS reads FROM ownership_change_read " +
          "WHERE parser_version = ? GROUP BY outcome",
        params: [OWNERSHIP_PARSER_VERSION],
      },
      {
        sql:
          "SELECT disclosure_key AS disclosure, stock_code AS stockCode " +
          "FROM ownership_change WHERE adds_up = 0 AND parser_version = ? " +
          `ORDER BY disclosure_key DESC LIMIT ${MAX_LISTED}`,
        params: [OWNERSHIP_PARSER_VERSION],
      },
      {
        sql:
          "SELECT disclosure_key AS disclosure, stock_code AS stockCode, " +
          "message FROM ownership_change_read " +
          "WHERE outcome = 'failed' AND parser_version = ? " +
          `ORDER BY disclosure_key DESC LIMIT ${MAX_LISTED}`,
        params: [OWNERSHIP_PARSER_VERSION],
      },
      {
        sql:
          "SELECT 'not-adding-up' AS outcome, COUNT(*) AS reads " +
          "FROM ownership_change WHERE adds_up = 0 AND parser_version = ?",
        params: [OWNERSHIP_PARSER_VERSION],
      },
    ])
  const [total = []] = yield* (yield* ArchiveDb).batch([
    {
      sql:
        "SELECT disclosures AS reads, 'all' AS outcome " +
        "FROM disclosure_category_count WHERE category = 'ownership-change'",
      params: [],
    },
  ])
  const read = new Map(
    (yield* decodeRows(Count)(counts)).map(({ outcome, reads }) => [
      outcome,
      reads,
    ])
  )
  const parsed = read.get("parsed") ?? 0
  const failedCount = read.get("failed") ?? 0
  const all = (yield* decodeRows(Count)(total))[0]?.reads ?? 0
  return OwnershipChangeCoverage.make({
    parserVersion: OWNERSHIP_PARSER_VERSION,
    parsed,
    notAddingUp: yield* decodeRows(Listed)(notAddingUp),
    notAddingUpCount:
      (yield* decodeRows(Count)(notAddingUpCount))[0]?.reads ?? 0,
    failed: yield* decodeRows(Failed)(failed),
    failedCount,
    waiting: Math.max(0, all - parsed - failedCount),
  })
})
