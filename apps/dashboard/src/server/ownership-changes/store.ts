// The ownership changes read by Grok, in HoldingsDb
// (holdings-migrations/0021_ownership_change.sql): a disclosure with its
// holders and their transactions, and what the last read of each found; and
// what each xAI answer cost, in ArchiveDb (archive-migrations/0026_xai_spend.sql).
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { jsonChunks, type SqlValue, type Statement } from "../d1.ts"
import type { DisclosureKey } from "../disclosures/key.ts"
import type { OwnershipChange } from "../disclosures/disclosure-index.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { readAtVersion } from "../holdings/read-at-version.ts"
import { holderKey } from "../holdings/holder-key.ts"
import type { CheckedReport } from "./answer.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// Those of `disclosures` a read at this parser version has read.
export const readChanges = readAtVersion(
  "ownership_change_read",
  OWNERSHIP_PARSER_VERSION
)

// Records what an xAI answer for the attachment `path` of `disclosure` cost,
// as it comes: a read that then fails spent it too.
export const recordSpend = Effect.fnUntraced(function* (
  disclosure: DisclosureKey,
  path: string,
  costTicks: number
) {
  const now = yield* DateTime.now
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT INTO xai_spend (day, spent_at, disclosure_key, path, " +
        "parser_version, cost_ticks) VALUES (?, ?, ?, ?, ?, ?)",
      params: [
        yield* wibDateAt(now),
        DateTime.formatIso(now),
        disclosure,
        path,
        OWNERSHIP_PARSER_VERSION,
        Math.round(costTicks),
      ],
    },
  ])
})

const readStatement = (
  { disclosure, day, stockCode }: OwnershipChange,
  outcome: "parsed" | "failed",
  message: string | null,
  costTicks: number,
  readAt: string
): Statement => ({
  sql:
    "INSERT OR REPLACE INTO ownership_change_read (disclosure_key, day, " +
    "stock_code, outcome, message, parser_version, cost_ticks, read_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  params: [
    disclosure,
    day,
    stockCode,
    outcome,
    message,
    OWNERSHIP_PARSER_VERSION,
    Math.round(costTicks),
    readAt,
  ],
})

const bool = (value: boolean | null) => (value === null ? null : Number(value))

// An ownership change read into rows.
export interface ParsedChange {
  readonly change: OwnershipChange
  readonly publishedAt: string
  readonly path: string
  readonly sha256: string
  readonly reports: ReadonlyArray<CheckedReport>
  readonly costTicks: number
}

// Replaces `parsed`'s rows whole, in one batch: a reader sees the old rows
// or the new.
//
// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
export const storeChange = Effect.fnUntraced(function* (
  { change, publishedAt, path, sha256, reports, costTicks }: ParsedChange,
  parsedAt: string
) {
  const holders: Array<ReadonlyArray<SqlValue>> = []
  const transactions: Array<ReadonlyArray<SqlValue>> = []
  for (const [index, report] of reports.entries()) {
    holders.push([
      change.disclosure,
      index + 1,
      report.holder,
      yield* holderKey(report.holder),
      bool(report.is_director_or_commissioner),
      report.shares_before,
      report.shares_after,
      report.voting_pct_before,
      report.voting_pct_after,
      Number(report.addsUp),
    ])
    for (const [number, each] of report.transactions.entries())
      transactions.push([
        change.disclosure,
        index + 1,
        number + 1,
        each.kind,
        each.ownership,
        each.shares,
        each.price_rp,
        each.date,
        each.purpose,
      ])
  }
  yield* (yield* HoldingsDb).batch([
    ...[
      "ownership_change_transaction",
      "ownership_change_holder",
      "ownership_change",
    ].map((table) => ({
      sql: `DELETE FROM ${table} WHERE disclosure_key = ?`,
      params: [change.disclosure],
    })),
    ...(yield* jsonChunks(holders)).map((chunk) => ({
      sql:
        "INSERT INTO ownership_change_holder (disclosure_key, number, " +
        "holder, holder_key, director_or_commissioner, shares_before, " +
        "shares_after, percent_before, percent_after, adds_up) " +
        "SELECT value->>0, value->>1, value->>2, value->>3, value->>4, " +
        "value->>5, value->>6, value->>7, value->>8, value->>9 " +
        "FROM json_each(?)",
      params: [chunk],
    })),
    ...(yield* jsonChunks(transactions)).map((chunk) => ({
      sql:
        "INSERT INTO ownership_change_transaction (disclosure_key, " +
        "holder_number, number, kind, ownership, shares, price, date, " +
        "purpose) SELECT value->>0, value->>1, value->>2, value->>3, " +
        "value->>4, value->>5, value->>6, value->>7, value->>8 " +
        "FROM json_each(?)",
      params: [chunk],
    })),
    {
      sql:
        "INSERT INTO ownership_change (disclosure_key, stock_code, day, " +
        "published_at, path, sha256, adds_up, parser_version, parsed_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      params: [
        change.disclosure,
        change.stockCode,
        change.day,
        publishedAt,
        path,
        sha256,
        Number(reports.every(({ addsUp }) => addsUp)),
        OWNERSHIP_PARSER_VERSION,
        parsedAt,
      ],
    },
    readStatement(change, "parsed", null, costTicks, parsedAt),
  ])
})

// Records an ownership change no answer could be read for. It keeps its
// earlier rows.
export const storeFailed = Effect.fnUntraced(function* (
  change: OwnershipChange,
  message: string,
  costTicks: number,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    readStatement(change, "failed", message, costTicks, readAt),
  ])
})
