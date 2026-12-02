// The register-report coverage (GLOSSARY.md): for each period, the companies
// whose register report is parsed, failed or missing, against the stocks
// listed in it. Spec apinrdw/kumora#835, user story 40, and #849.
import { StockCode, wibDateAt } from "@workspace/relay"
import { type DateTime, Effect, Schema } from "effect"

import { Month, monthAfter, monthOf } from "@/domain/holdings"

import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { FIRST_PERIOD } from "../holdings/register-report.ts"
import { COUNTED_MONTH, FOUND_MONTH } from "./counted-month.ts"
import { ReadOutcome } from "./store.ts"

// A stock, or the disclosure of a report IDX names none for.
const Company = Schema.Union([StockCode, DisclosureKey])
export type Company = typeof Company.Type
const isStockCode = Schema.is(StockCode)

// Failed reads of a period that share their reason.
const FailedReports = Schema.Struct({
  message: Schema.String,
  // Whether the read ended before finding the report's period: it counts in
  // the month before its publish day's, when that month's reports are due.
  periodUnread: Schema.Boolean,
  // Their stocks, or the disclosure's key when IDX names none.
  companies: Schema.Array(Company),
})

const CoveredPeriod = Schema.Struct({
  period: Month,
  // How many stocks were listed in it: those in its investor-classification
  // report. Null when that isn't parsed, and so is `missing`.
  listed: Schema.NullOr(Schema.Number),
  parsed: Schema.Array(StockCode),
  failed: Schema.Array(FailedReports),
  // The listed stocks with no report read: not filed, not archived, or
  // archived and waiting for a run.
  missing: Schema.NullOr(Schema.Array(StockCode)),
})
export type CoveredPeriod = typeof CoveredPeriod.Type

// The most the coverage holds: its newest periods, and of each the last read
// companies. IDX lists ~960, so five years take ~420 KB as JSON. A company has
// one read a period, and a month lists at most 2,000 stocks (ADR 0045).
const MAX_PERIODS = 60
const MAX_COMPANIES = 2_000

// What each company's read of each period found. Of a company's several
// reports of one, as a month's report and its correction, the last published
// counts: the key starts with the publish time. Grouped, so a row is a list
// and not a company. ?1 is the first period.
const READS =
  "WITH reads AS (SELECT disclosure_key, " +
  "COALESCE(stock_code, disclosure_key) AS company, outcome, " +
  `${FOUND_MONTH} IS NULL AS period_unread, message, ` +
  `${COUNTED_MONTH} AS counted ` +
  "FROM register_report_read WHERE outcome IN ('parsed', 'failed')), " +
  "latest AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY counted, company " +
  "ORDER BY disclosure_key DESC) AS n FROM reads WHERE counted >= ?1), " +
  "ranked AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY counted " +
  "ORDER BY disclosure_key DESC) AS place FROM latest WHERE n = 1) " +
  "SELECT counted AS period, outcome, period_unread, message, " +
  "json_group_array(company) AS companies FROM ranked " +
  `WHERE place <= ${MAX_COMPANIES} ` +
  "GROUP BY counted, outcome, period_unread, message " +
  "ORDER BY counted, message"

const ReadsRow = Schema.Struct({
  period: Month,
  outcome: ReadOutcome.pick(["parsed", "failed"]),
  period_unread: Schema.Number,
  message: Schema.NullOr(Schema.String),
  companies: Schema.fromJsonString(Schema.Array(Company)),
})
type ReadsRow = typeof ReadsRow.Type

// Each period's listed stocks, from the period ?1 on. The
// investor-classification report lists the stocks with a price, 962 in Oct
// 2026. The investor-type report adds ~43 delisted or long-suspended ones and
// the sector table is today's, so neither says who should have filed for a
// past month.
const LISTED =
  "SELECT substr(m.date, 1, 7) AS period, " +
  "json_group_array(s.stock_code) AS companies FROM " +
  "(SELECT MAX(data_date) AS date FROM classification_month " +
  "WHERE data_date >= ?1 GROUP BY substr(data_date, 1, 7)) AS m " +
  "JOIN classification_stock_month AS s ON s.data_date = m.date " +
  "GROUP BY m.date"

const ListedRow = Schema.Struct({
  period: Month,
  companies: Schema.fromJsonString(Schema.Array(StockCode)),
})

// The first and last period covered as of `now`: the newest MAX_PERIODS since
// FIRST_PERIOD, to the month before `now`'s in WIB, whose reports are being
// filed.
const coveredTo = Effect.fnUntraced(function* (now: DateTime.DateTime) {
  const month = yield* monthOf(yield* wibDateAt(now))
  const oldest = yield* monthAfter(month, -MAX_PERIODS)
  return {
    first: oldest > FIRST_PERIOD ? oldest : FIRST_PERIOD,
    due: yield* monthAfter(month, -1),
  }
})

// Every period from `first` to `last`, newest first.
const periodsOf = Effect.fnUntraced(function* (first: Month, last: Month) {
  const periods: Array<Month> = []
  for (let period = first; period <= last; period = yield* monthAfter(period))
    periods.unshift(period)
  return periods
})

const coveredPeriod = Effect.fnUntraced(function* (
  period: Month,
  reads: ReadonlyArray<ReadsRow>,
  listed: ReadonlyArray<StockCode> | undefined
) {
  const read = new Set<string>(reads.flatMap(({ companies }) => companies))
  return CoveredPeriod.make({
    period,
    listed: listed?.length ?? null,
    parsed: reads
      .filter(({ outcome }) => outcome === "parsed")
      .flatMap(({ companies }) => companies.filter(isStockCode))
      .sort(),
    failed: reads
      .filter(({ outcome }) => outcome === "failed")
      .map(({ message, period_unread, companies }) => ({
        message: message ?? "No reason was recorded",
        periodUnread: period_unread === 1,
        companies: [...companies].sort(),
      })),
    missing: listed?.filter((code) => !read.has(code)).sort() ?? null,
  })
})

export const registerReportCoverage = Effect.fnUntraced(function* (
  now: DateTime.DateTime
) {
  const { first, due } = yield* coveredTo(now)
  const [readRows = [], listedRows = []] = yield* (yield* HoldingsDb).batch([
    { sql: READS, params: [first] },
    { sql: LISTED, params: [first] },
  ])
  const reads = yield* decodeRows(ReadsRow)(readRows)
  const listed = new Map(
    (yield* decodeRows(ListedRow)(listedRows)).map(({ period, companies }) => [
      period,
      companies,
    ])
  )
  // A period already read, before its month ended, is the newest.
  const newest = reads.at(-1)?.period ?? due
  const periods = yield* periodsOf(first, newest > due ? newest : due)
  return yield* Effect.forEach(periods.slice(0, MAX_PERIODS), (period) =>
    coveredPeriod(
      period,
      reads.filter((read) => read.period === period),
      listed.get(period)
    )
  )
})
