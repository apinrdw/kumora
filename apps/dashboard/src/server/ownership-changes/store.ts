// The ownership changes read by rules or Workers AI, in HoldingsDb
// (holdings-migrations/0021_ownership_change.sql): a disclosure with its
// holders and their transactions, what the last read of each found, and
// which went over the day's cap (0023_ownership_change_over_cap.sql).
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import type { WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { decodeRows, jsonChunks, type SqlValue, type Statement } from "../d1.ts"
import type { OwnershipChange } from "../disclosures/disclosure-index.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { readAtVersion } from "../holdings/read-at-version.ts"
import { holderKey } from "../holdings/holder-key.ts"
import type { CheckedReport } from "./answer.ts"
import { OWNERSHIP_PARSER_VERSION } from "./version.ts"

// The files those of `disclosures` a read at this parser version has read
// were read from (read-at-version.ts).
export const readChanges = readAtVersion(
  "ownership_change_read",
  OWNERSHIP_PARSER_VERSION
)

const readStatement = Effect.fnUntraced(function* (
  { disclosure, day, stockCode, file }: OwnershipChange,
  outcome: "parsed" | "failed",
  message: string | null,
  costTicks: number,
  readAt: string
) {
  return {
    sql:
      "INSERT OR REPLACE INTO ownership_change_read (disclosure_key, day, " +
      "stock_code, outcome, message, parser_version, cost_ticks, read_at, " +
      "file_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    params: [
      disclosure,
      day,
      stockCode,
      outcome,
      message,
      OWNERSHIP_PARSER_VERSION,
      Math.round(costTicks),
      readAt,
      file,
    ],
  } satisfies Statement
})

const bool = Effect.fnUntraced(function* (value: boolean | null) {
  return value === null ? null : Number(value)
})

// An ownership change read into rows.
export interface ParsedChange {
  readonly change: OwnershipChange
  readonly publishedAt: string
  readonly path: string
  readonly sha256: string
  readonly reports: ReadonlyArray<CheckedReport>
  readonly costTicks: number
}

// Removes a disclosure's rows, the inferred brokers matched against them
// (../inferred-brokers/store.ts) among them.
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
const removeStatements = Effect.fnUntraced(function* (
  disclosure: DisclosureKey
) {
  return [
    "inferred_broker_trade",
    "inferred_broker_match",
    "ownership_change_transaction",
    "ownership_change_holder",
    "ownership_change",
  ].map((table): Statement => ({
    sql: `DELETE FROM ${table} WHERE disclosure_key = ?`,
    params: [disclosure],
  }))
})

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
      yield* bool(report.is_director_or_commissioner),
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
    ...(yield* removeStatements(change.disclosure)),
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
    yield* readStatement(change, "parsed", null, costTicks, parsedAt),
  ])
})

// Records an ownership change no answer could be read for. It keeps its
// earlier rows, unless its answer was rejected (storeRejected).
export const storeFailed = Effect.fnUntraced(function* (
  change: OwnershipChange,
  message: string,
  costTicks: number,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    yield* readStatement(change, "failed", message, costTicks, readAt),
  ])
})

// Records an ownership change whose Workers AI answer had a share figure that
// isn't in its file's text, and removes its earlier rows: an earlier answer's
// may be as wrong, and shown beside the failure they'd pass for right.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
export const storeRejected = Effect.fnUntraced(function* (
  change: OwnershipChange,
  message: string,
  costTicks: number,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    ...(yield* removeStatements(change.disclosure)),
    yield* readStatement(change, "failed", message, costTicks, readAt),
  ])
})

// Records that `change` went over the cap on the WIB day `day`
// (holdings-migrations/0023_ownership_change_over_cap.sql).
export const storeOverCap = Effect.fnUntraced(function* (
  change: OwnershipChange,
  day: WibDate
) {
  yield* (yield* HoldingsDb).batch([
    {
      sql:
        "INSERT OR REPLACE INTO ownership_change_over_cap " +
        "(disclosure_key, day) VALUES (?, ?)",
      params: [change.disclosure, day],
    },
  ])
})

// Those of `disclosures` that went over the cap on the WIB day `day`.
export const overCapOn = Effect.fnUntraced(function* (
  day: WibDate,
  disclosures: ReadonlyArray<DisclosureKey>
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT disclosure_key FROM ownership_change_over_cap WHERE " +
        "disclosure_key IN (SELECT value FROM json_each(?)) AND day = ?",
      params: [JSON.stringify(disclosures), day],
    },
  ])
  const over = yield* decodeRows(
    Schema.Struct({ disclosure_key: DisclosureKey })
  )(rows)
  return new Set(over.map(({ disclosure_key }) => disclosure_key))
})
