// The parse coverage (GLOSSARY.md, "Parse coverage") of a kind a parse run
// reads, a Report kind or a KSEI report kind: each archived month's state,
// laid out year by month (../archive/month-grid.ts), or each archived
// trading day's, laid out month by day; the KSEI archive's goes on its
// months wall instead (../ksei/coverage.ts). Any parse run's kind has one
// (parse-runs.ts). Spec apinrdw/kumora#458, and #673, "Admin".
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { monthGrid } from "../archive/month-grid.ts"
import type { NewestVersion } from "../archive/report-index.ts"
import { RunId } from "../archive/run.ts"
import {
  ParsedMonth,
  parsedMonths,
  staleCauses,
  unparsedMonths,
  unparsedNow,
} from "./months-to-parse.ts"
import type { ParseRunResult } from "./parse-run-result.ts"
import type { MonthSource } from "./parse-steps.ts"

// parsed: its parsed holdings come from its newest version, by the current
// parser version. stale: they come from an older version or parser version.
// failed: the last parse run that tried it failed on it, whatever holdings
// it has. empty: its newest version is an empty holdings report, which only
// a KSEI report kind has. not-parsed: it has none.
const ParseCoverageState = Schema.Literals([
  "parsed",
  "stale",
  "failed",
  "empty",
  "not-parsed",
])
export type ParseCoverageState = typeof ParseCoverageState.Type

const StaleCause = Schema.Literals(["newer-version", "parser-updated"])
export type StaleCause = typeof StaleCause.Type

// An archived month, as a cell of the grid and its detail panel.
export const ParseCoverageMonth = Schema.Struct({
  // The archived date the cell shows.
  date: Schema.String,
  state: ParseCoverageState,
  // The SHA-256 of its newest archived version: what a parse run reads.
  newestSha256: Schema.String,
  // Its parsed holdings, null when it has none.
  parsed: Schema.NullOr(ParsedMonth),
  // Why its parsed holdings are stale; empty when they aren't, or it has
  // none.
  staleCauses: Schema.Array(StaleCause),
  // Its parse failure in the last parse run that tried it, null when it had
  // none.
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, run: RunId })),
})
export type ParseCoverageMonth = typeof ParseCoverageMonth.Type

// An expected report the archive lacks, as a cell: a missing report, a late
// one, or both (GLOSSARY.md, "Missing report", "Late report"). Either is marked
// Missing. Only a kind whose layout adds them has any
// (../shareholding/expected-reports.ts).
export const AbsentReport = Schema.Struct({
  // Its trading day, YYYY-MM-DD, or a monthly kind's month, YYYY-MM.
  date: Schema.String,
  state: Schema.Literal("missing"),
  // The start of the archive run it should be held by, an ISO instant; null
  // when no trading calendar reaches it, or IDX's list starts after it.
  deadline: Schema.NullOr(Schema.String),
  // Whether it is a late report (GLOSSARY.md): never where no schedule runs.
  late: Schema.Boolean,
})
export type AbsentReport = typeof AbsentReport.Type

const ParseCoverageCell = Schema.Union([ParseCoverageMonth, AbsentReport])
export type ParseCoverageCell = typeof ParseCoverageCell.Type

const ParseCoverage = Schema.Array(
  Schema.Struct({
    year: Schema.Number,
    // January to December; null for a month with no archived report that
    // isn't missing.
    months: Schema.Array(Schema.NullOr(ParseCoverageCell)),
  })
)
export type ParseCoverage = typeof ParseCoverage.Type

// The month archived at `date`, whose newest version is `sha256`.
const parseCoverageMonth = Effect.fnUntraced(function* (
  date: string,
  sha256: string,
  month: ParsedMonth | undefined,
  failure: ParseCoverageMonth["failure"],
  empty: boolean,
  parserVersion: number
) {
  const causes =
    month === undefined ? [] : yield* staleCauses(month, sha256, parserVersion)
  return ParseCoverageMonth.make({
    date,
    state:
      failure !== null
        ? "failed"
        : empty
          ? "empty"
          : month === undefined
            ? "not-parsed"
            : causes.length > 0
              ? "stale"
              : "parsed",
    newestSha256: sha256,
    parsed: month ?? null,
    staleCauses: causes,
    failure,
  })
})

// Each archived date of `source` as a cell, oldest first. `newest` is each
// archived date's newest version, oldest first. `lastFinished` is the kind's
// last finished parse run, whose parse failures mark dates failed, as does a
// rejection of a date's newest version by the current parser, which later
// scheduled runs leave alone.
export const parseCoverageCells = Effect.fnUntraced(function* (
  source: Pick<MonthSource, "tables" | "parserVersion">,
  newest: ReadonlyArray<NewestVersion>,
  lastFinished: ParseRunResult | undefined
) {
  const parsed = yield* parsedMonths(source.tables)
  const unparsed = yield* unparsedMonths(source.tables)
  const failures = new Map(
    lastFinished?.parseFailures.map(({ date, message }) => [
      date,
      { message, run: lastFinished.id },
    ])
  )
  return yield* Effect.forEach(
    newest,
    Effect.fnUntraced(function* ({ date, sha256 }) {
      const read = yield* unparsedNow(
        unparsed.get(date),
        sha256,
        source.parserVersion
      )
      // Decision: a rejected report waits for a new version or an admin's run
      // (apps/dashboard/docs/adr/0165-a-rejected-report-waits-for-a-new-version.md)
      const rejected =
        read?.outcome === "rejected"
          ? { message: read.message ?? "", run: read.run }
          : null
      return yield* parseCoverageMonth(
        date,
        sha256,
        parsed.get(date),
        failures.get(date) ?? rejected,
        read?.outcome === "empty",
        source.parserVersion
      )
    })
  )
})

// The last year or month (by `length` of an ISO date) to lay out: the current
// one in WIB, or the last cell's, if later.
const lastPeriod = Effect.fnUntraced(function* (
  cells: ReadonlyArray<Pick<ParseCoverageCell, "date">>,
  length: 4 | 7
) {
  const today = (yield* wibDateAt(yield* DateTime.now)).slice(0, length)
  const last = cells.at(-1)?.date.slice(0, length) ?? today
  return last > today ? last : today
})

// A monthly kind's cells, laid out year by month, from its first archived
// month's year through the last year; empty before any month is archived.
// Only a kind given absent reports' cells has any.
export const parseCoverageByMonth = Effect.fnUntraced(function* <
  Cell extends ParseCoverageCell,
>(cells: ReadonlyArray<Cell>) {
  const first = cells.at(0)
  if (first === undefined) return []
  // A cell is a month, and each kind publishes at most one report
  // a month. Should two archived dates share one, the cell shows the later:
  // `cells` is oldest first, so the later date overwrites the earlier.
  const byMonth = new Map(cells.map((cell) => [cell.date.slice(0, 7), cell]))
  return yield* monthGrid(
    Number(first.date.slice(0, 4)),
    `${yield* lastPeriod(cells, 4)}-12`,
    Effect.fnUntraced(function* (month) {
      return byMonth.get(month) ?? null
    })
  )
})

// A daily kind's parse coverage (the Above-5% parse run's): a row per month,
// from its first archived day's month to the current one in WIB (or its last
// archived day's, if later), oldest first.
const DailyParseCoverage = Schema.Array(
  Schema.Struct({
    // YYYY-MM.
    month: Schema.String,
    // Its days from the 1st, each its archived trading day; null for a day
    // with no archived report that isn't missing, and none past the last
    // archived day.
    days: Schema.Array(Schema.NullOr(ParseCoverageCell)),
  })
)
export type DailyParseCoverage = typeof DailyParseCoverage.Type

// A daily kind's cells, laid out month by day; empty before any day is
// archived.
export const parseCoverageByDay = Effect.fnUntraced(function* <
  Cell extends ParseCoverageCell,
>(cells: ReadonlyArray<Cell>) {
  const first = cells.at(0)
  if (first === undefined) return []
  const byMonth = new Map<string, Array<Cell | null>>()
  for (const cell of cells) {
    const days = byMonth.get(cell.date.slice(0, 7)) ?? []
    days[Number(cell.date.slice(8, 10)) - 1] = cell
    byMonth.set(cell.date.slice(0, 7), days)
  }
  const months = (yield* monthGrid(
    Number(first.date.slice(0, 4)),
    yield* lastPeriod(cells, 7),
    Effect.succeed
  ))
    .flatMap(({ months: ofYear }) => ofYear)
    .filter((month) => month >= first.date.slice(0, 7))
  return months.map((month) => ({
    month,
    // Array.from fills a sparse array's holes with undefined.
    days: Array.from(byMonth.get(month) ?? [], (day) => day ?? null),
  }))
})
