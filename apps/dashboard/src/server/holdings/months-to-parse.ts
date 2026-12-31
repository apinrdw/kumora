// Which archived months to parse into parsed holdings: a month is parsed
// when its newest archived version (by fetched-at) or the parser's version
// differs from the version its parsed holdings came from, or when it has
// none, unless a parse run already read that version with that parser and
// parsed nothing from it, which only a run an admin starts reads again.
// Every parse run's reconcile uses it (parse-steps.ts); the parse coverage
// (parse-coverage.ts) shows the same states, from the report index.
import { Effect, Schema } from "effect"

import { ArchiveBucket } from "../archive/bucket.ts"
import { parseRecordName } from "../archive/record-key.ts"
import type { NewestVersion } from "../archive/report-index.ts"
import { RunId } from "../archive/run.ts"
import { HoldingsDb } from "./db.ts"

// The parsed holdings tables of a kind a parse run reads, a Report kind or a
// KSEI report kind: its month record table, keyed by `dateColumn`, and its
// stock table.
export interface MonthTables {
  readonly month: string
  readonly stock: string
  readonly dateColumn: string
}

// The version a month's parsed holdings came from.
const ParsedVersion = Schema.Struct({
  sha256: Schema.String,
  parserVersion: Schema.Number,
})
type ParsedVersion = typeof ParsedVersion.Type

// A month's parsed holdings, as the parse coverage shows them.
export const ParsedMonth = Schema.Struct({
  ...ParsedVersion.fields,
  // An ISO instant.
  parsedAt: Schema.String,
})
export type ParsedMonth = typeof ParsedMonth.Type

// The version each parsed month came from, by date: all reconcile reads.
export const parsedVersions = Effect.fnUntraced(function* ({
  month,
  dateColumn,
}: MonthTables) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT ${dateColumn} AS date, sha256, parser_version FROM ${month}`,
      params: [],
    },
  ])
  const months = Schema.decodeUnknownSync(
    Schema.Array(
      Schema.Struct({
        date: Schema.String,
        sha256: Schema.String,
        parser_version: Schema.Number,
      })
    )
  )(rows)
  return new Map<string, ParsedVersion>(
    months.map(({ date, sha256, parser_version }) => [
      date,
      { sha256, parserVersion: parser_version },
    ])
  )
})

// A month a parse run read but parsed nothing from
// (holdings-migrations/0020_unparsed_month.sql): the parser rejected it, or
// it is an empty holdings report.
export const UnparsedMonth = Schema.Struct({
  ...ParsedVersion.fields,
  outcome: Schema.Literals(["rejected", "empty"]),
  // Why the parser rejected it; null when empty.
  message: Schema.NullOr(Schema.String),
  // The parse run that read it.
  run: RunId,
})
export type UnparsedMonth = typeof UnparsedMonth.Type

// Each month of the kind a parse run read but parsed nothing from, by date.
export const unparsedMonths = Effect.fnUntraced(function* ({
  month,
}: MonthTables) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT date, sha256, parser_version, outcome, message, run " +
        "FROM unparsed_month WHERE month_table = ?",
      params: [month],
    },
  ])
  const months = Schema.decodeUnknownSync(
    Schema.Array(
      Schema.Struct({
        date: Schema.String,
        sha256: Schema.String,
        parser_version: Schema.Number,
        outcome: UnparsedMonth.fields.outcome,
        message: Schema.NullOr(Schema.String),
        run: RunId,
      })
    )
  )(rows)
  return new Map<string, UnparsedMonth>(
    months.map(({ date, parser_version, ...rest }) => [
      date,
      UnparsedMonth.make({ ...rest, parserVersion: parser_version }),
    ])
  )
})

// Records that the parse run `run` read the month at `date` and parsed
// nothing from it, replacing what an earlier read of the month recorded.
export const recordUnparsed = Effect.fnUntraced(function* (
  { month }: MonthTables,
  date: string,
  unparsed: UnparsedMonth,
  readAt: string
) {
  yield* (yield* HoldingsDb).batch([
    {
      sql:
        "INSERT INTO unparsed_month (month_table, date, sha256, parser_version, outcome, message, run, read_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (month_table, date) DO UPDATE SET sha256 = excluded.sha256, " +
        "parser_version = excluded.parser_version, outcome = excluded.outcome, " +
        "message = excluded.message, run = excluded.run, read_at = excluded.read_at",
      params: [
        month,
        date,
        unparsed.sha256,
        unparsed.parserVersion,
        unparsed.outcome,
        unparsed.message,
        unparsed.run,
        readAt,
      ],
    },
  ])
})

// What a parse run's read of the month's newest version `sha256` found, when
// it was by the current parser: undefined when no run has read that version
// with it.
// Decision: a rejected report waits for a new version or an admin's run
// (apps/dashboard/docs/adr/0165-a-rejected-report-waits-for-a-new-version.md)
export const unparsedNow = Effect.fnUntraced(function* (
  unparsed: UnparsedMonth | undefined,
  sha256: string,
  parserVersion: number
) {
  return unparsed?.sha256 === sha256 && unparsed.parserVersion === parserVersion
    ? unparsed
    : undefined
})

// Each parsed month, by date, with when it was parsed: what the parse
// coverage reads. Never the stock table, which an admin page's read would go
// through whole: stocksParsed counts one month's.
export const parsedMonths = Effect.fnUntraced(function* ({
  month,
  dateColumn,
}: MonthTables) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT ${dateColumn} AS date, sha256, parser_version, parsed_at FROM ${month}`,
      params: [],
    },
  ])
  const months = Schema.decodeUnknownSync(
    Schema.Array(
      Schema.Struct({
        date: Schema.String,
        sha256: Schema.String,
        parser_version: Schema.Number,
        parsed_at: Schema.String,
      })
    )
  )(rows)
  return new Map<string, ParsedMonth>(
    months.map(({ date, sha256, parser_version, parsed_at }) => [
      date,
      ParsedMonth.make({
        sha256,
        parserVersion: parser_version,
        parsedAt: parsed_at,
      }),
    ])
  )
})

// How many stocks the parsed holdings of the month at `date` hold, 0 when it
// has none. Distinct stocks, as a holder table (above-1%, above-5%) holds a
// row per holder. Each stock table's primary key starts with the date, so
// this reads that month's rows alone.
export const stocksParsed = Effect.fnUntraced(function* (
  { stock, dateColumn }: MonthTables,
  date: string
) {
  const [rows] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT COUNT(DISTINCT stock_code) AS stocks FROM ${stock} WHERE ${dateColumn} = ?`,
      params: [date],
    },
  ])
  const [{ stocks }] = Schema.decodeUnknownSync(
    Schema.Tuple([Schema.Struct({ stocks: Schema.Number })])
  )(rows)
  return stocks
})

// Each date archived under `prefix`, oldest first, with the SHA-256 of its
// newest version by fetched-at: the version a parse run reads. The parse
// coverage reads the same from the report index (newestVersions in
// ../archive/report-index.ts), so it agrees with what the next run picks.
// The parse coverage tests hold the two to the same pick, a tie included.
// A Deep backfill's probes read the Securities holdings reports it picks
// (../ksei/deep.ts).
export const newestVersions = Effect.fnUntraced(function* (prefix: string) {
  const newest = new Map<string, { sha256: string; fetchedAt: string }>()
  for (const { key } of yield* (yield* ArchiveBucket).list(prefix)) {
    const record = yield* parseRecordName(key.slice(prefix.length))
    if (record === undefined) continue
    const { date, sha256, fetchedAt } = record
    const held = newest.get(date)
    if (held === undefined || fetchedAt > held.fetchedAt)
      newest.set(date, { sha256, fetchedAt })
  }
  return [...newest]
    .map(([date, { sha256 }]) => ({ date, sha256 }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
})

// Why a month's parsed holdings are stale: its newest version is `sha256`,
// not theirs, or the parser's version is `parserVersion`, not theirs. Empty
// when neither.
export const staleCauses = Effect.fnUntraced(function* (
  month: ParsedVersion,
  sha256: string,
  parserVersion: number
) {
  return [
    ...(month.sha256 === sha256 ? [] : (["newer-version"] as const)),
    ...(month.parserVersion === parserVersion
      ? []
      : (["parser-updated"] as const)),
  ]
})

// Whether a month whose newest version is `sha256` is to be parsed: it has
// no parsed holdings, or they are stale, and no run read that version with
// the current parser and parsed nothing from it.
const needsParse = Effect.fnUntraced(function* (
  month: ParsedVersion | undefined,
  unparsed: UnparsedMonth | undefined,
  sha256: string,
  parserVersion: number
) {
  if ((yield* unparsedNow(unparsed, sha256, parserVersion)) !== undefined)
    return false
  return (
    month === undefined ||
    (yield* staleCauses(month, sha256, parserVersion)).length > 0
  )
})

// Those of `newest`, each date's newest version, to parse, in its order.
export const unparsedOf = Effect.fnUntraced(function* (
  newest: ReadonlyArray<NewestVersion>,
  parsed: ReadonlyMap<string, ParsedVersion>,
  unparsed: ReadonlyMap<string, UnparsedMonth>,
  parserVersion: number
) {
  return yield* Effect.filter(newest, ({ date, sha256 }) =>
    needsParse(parsed.get(date), unparsed.get(date), sha256, parserVersion)
  )
})
