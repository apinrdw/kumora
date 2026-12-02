// The parsed register reports in HoldingsDb
// (holdings-migrations/0017_register_report.sql): a report with its rows, and
// what the last read of each candidate found.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { Month } from "@/domain/holdings"

import { decodeRows, jsonChunks, type SqlValue, type Statement } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { holderKey } from "../holdings/holder-key.ts"
import { namesOnePerson } from "../holdings/names-one-person.ts"
import type { OwnerRow } from "../holdings/register-report.ts"

// Bumped whenever parsing changes what it stores, the holder key and
// namesOnePerson included: the run then reads every report again.
const REGISTER_REPORT_PARSER_VERSION = 1

// What a read of a candidate found: the CHECK of register_report_read
// (holdings-migrations/0017_register_report.sql) lists the same.
export const ReadOutcome = Schema.Literals([
  "parsed",
  "early",
  "other",
  "failed",
])
type ReadOutcome = typeof ReadOutcome.Type

// Those of `disclosures`, a page of candidates, a run at this parser version
// has read.
export const readCandidates = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT disclosure_key FROM register_report_read WHERE " +
        "disclosure_key IN (SELECT value FROM json_each(?)) " +
        "AND parser_version = ?",
      params: [JSON.stringify(disclosures), REGISTER_REPORT_PARSER_VERSION],
    },
  ])
  const keys = yield* decodeRows(
    Schema.Struct({ disclosure_key: DisclosureKey })
  )(rows)
  return new Set(keys.map(({ disclosure_key }) => disclosure_key))
})

// Whether a run at any parser version parsed `disclosure`, so it has rows to
// keep.
export const wasParsed = Effect.fnUntraced(function* (
  disclosure: DisclosureKey
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: "SELECT 1 FROM register_report WHERE disclosure_key = ?",
      params: [disclosure],
    },
  ])
  return rows.length > 0
})

// A disclosure a run read.
interface Candidate {
  readonly disclosure: DisclosureKey
  readonly day: WibDate
  readonly stockCode: StockCode | null
}

// A candidate read as a report.
export interface ParsedReport extends Candidate {
  readonly stockCode: StockCode
  readonly period: Month
  readonly publishedAt: string
  readonly path: string
  readonly sha256: string
  readonly rows: ReadonlyArray<OwnerRow>
}

const upsert = (table: string, values: Readonly<Record<string, SqlValue>>) =>
  Effect.sync((): Statement => {
    const columns = Object.keys(values)
    return {
      sql:
        `INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) ` +
        `VALUES (${columns.map(() => "?").join(", ")})`,
      params: Object.values(values),
    }
  })

// What a read of `candidate` found, replacing the last's.
const readStatement = (
  { disclosure, day, stockCode }: Candidate,
  outcome: ReadOutcome,
  period: Month | null,
  message: string | null,
  readAt: string
) =>
  upsert("register_report_read", {
    disclosure_key: disclosure,
    day,
    stock_code: stockCode,
    outcome,
    period,
    message,
    parser_version: REGISTER_REPORT_PARSER_VERSION,
    read_at: readAt,
  })

const deleteRows = (disclosure: DisclosureKey) =>
  Effect.sync((): ReadonlyArray<Statement> =>
    ["register_report_owner", "register_report"].map((table) => ({
      sql: `DELETE FROM ${table} WHERE disclosure_key = ?`,
      params: [disclosure],
    }))
  )

// Replaces `report` whole, in one batch: a reader sees the old rows or the
// new.
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
//
// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
export const storeReport = Effect.fnUntraced(function* (
  report: ParsedReport,
  parsedAt: string
) {
  const rows: Array<ReadonlyArray<SqlValue>> = []
  for (const row of report.rows)
    rows.push([
      report.disclosure,
      row.number,
      row.name,
      yield* holderKey(row.name),
      Number(row.direct),
      row.route,
      row.percentage,
      row.thousandths,
      Number(yield* namesOnePerson(row.name)),
    ])
  yield* (yield* HoldingsDb).batch([
    ...(yield* deleteRows(report.disclosure)),
    ...(yield* jsonChunks(rows)).map((chunk) => ({
      sql:
        "INSERT INTO register_report_owner (disclosure_key, number, name, " +
        "holder_key, direct, route, percentage, percentage_thousandths, " +
        "one_person) SELECT value->>0, value->>1, value->>2, value->>3, " +
        "value->>4, value->>5, value->>6, value->>7, value->>8 " +
        "FROM json_each(?)",
      params: [chunk],
    })),
    yield* upsert("register_report", {
      disclosure_key: report.disclosure,
      stock_code: report.stockCode,
      period: report.period,
      day: report.day,
      published_at: report.publishedAt,
      path: report.path,
      sha256: report.sha256,
      parser_version: REGISTER_REPORT_PARSER_VERSION,
      parsed_at: parsedAt,
    }),
    yield* readStatement(report, "parsed", report.period, null, parsedAt),
  ])
})

// Records a candidate that isn't a report to parse, and drops the rows an
// earlier parser version read from it.
export const storePassedOver = Effect.fnUntraced(function* (
  candidate: Candidate,
  outcome: Extract<ReadOutcome, "early" | "other">,
  period: Month | null,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    ...(yield* deleteRows(candidate.disclosure)),
    yield* readStatement(candidate, outcome, period, null, readAt),
  ])
})

// Records a report that couldn't be parsed. It keeps its earlier rows.
export const storeFailed = Effect.fnUntraced(function* (
  candidate: Candidate,
  period: Month | null,
  message: string,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    yield* readStatement(candidate, "failed", period, message, readAt),
  ])
})
