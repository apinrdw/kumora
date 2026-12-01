// The register-report coverage (GLOSSARY.md): for each period, the companies
// whose register report is parsed, failed or missing, against the stocks
// listed in it. Spec apinrdw/kumora#835, user story 40, and #849.
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { decodeRows, type Statement } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { FIRST_PERIOD } from "../holdings/register-report.ts"

// Failed reads of a period that share their reason.
const FailedReports = Schema.Struct({
  message: Schema.String,
  // Whether the read ended before finding the report's period: it counts in
  // the month before its publish day's, when that month's reports are due.
  periodUnread: Schema.Boolean,
  // Their stocks, or the disclosure's key when IDX names none.
  companies: Schema.Array(Schema.String),
})

const CoveredPeriod = Schema.Struct({
  // YYYY-MM.
  period: Schema.String,
  // How many stocks were listed in it: those in its investor-classification
  // report. Null when that isn't parsed, and so is `missing`.
  listed: Schema.NullOr(Schema.Number),
  parsed: Schema.Array(Schema.String),
  failed: Schema.Array(FailedReports),
  // The listed stocks with no report read: not filed, not archived, or
  // archived and waiting for a run.
  missing: Schema.NullOr(Schema.Array(Schema.String)),
})
export type CoveredPeriod = typeof CoveredPeriod.Type

// The most bytes the coverage may take as JSON in the admin page's load: a
// period's ~960 companies are in one list each, ~7 KB a period, so this holds
// until about 2032.
export const MAX_COVERAGE_BYTES = 512 * 1024

// What each company's read of each period found. Of a company's several
// reports of one, as a month's report and its correction, the last published
// counts: the key starts with the publish time. Grouped, so a row is a list
// and not a company.
const READS: Statement = {
  sql:
    "WITH reads AS (SELECT disclosure_key, " +
    "COALESCE(stock_code, disclosure_key) AS company, outcome, " +
    "period IS NULL AS period_unread, message, COALESCE(period, " +
    "strftime('%Y-%m', day, 'start of month', '-1 month')) AS period " +
    "FROM register_report_read WHERE outcome IN ('parsed', 'failed')), " +
    "ranked AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY period, company " +
    "ORDER BY disclosure_key DESC) AS n FROM reads) " +
    "SELECT period, outcome, period_unread, message, " +
    "json_group_array(company) AS companies FROM ranked " +
    "WHERE n = 1 AND period >= ? " +
    "GROUP BY period, outcome, period_unread, message " +
    "ORDER BY period, message",
  params: [FIRST_PERIOD],
}

const ReadsRow = Schema.Struct({
  period: Schema.String,
  outcome: Schema.Literals(["parsed", "failed"]),
  period_unread: Schema.Number,
  message: Schema.NullOr(Schema.String),
  companies: Schema.fromJsonString(Schema.Array(Schema.String)),
})
type ReadsRow = typeof ReadsRow.Type

// Each period's listed stocks. The investor-classification report lists the
// stocks with a price, 962 in Oct 2026. The investor-type report adds ~43
// delisted or long-suspended ones and the sector table is today's, so neither
// says who should have filed for a past month.
const LISTED: Statement = {
  sql:
    "SELECT substr(m.date, 1, 7) AS period, " +
    "json_group_array(s.stock_code) AS companies FROM " +
    "(SELECT MAX(data_date) AS date FROM classification_month " +
    "WHERE data_date >= ? GROUP BY substr(data_date, 1, 7)) AS m " +
    "JOIN classification_stock_month AS s ON s.data_date = m.date " +
    "GROUP BY m.date",
  params: [FIRST_PERIOD],
}

const ListedRow = Schema.Struct({
  period: Schema.String,
  companies: Schema.fromJsonString(Schema.Array(Schema.String)),
})

// The month `period` (YYYY-MM) is followed by, or with -1, follows.
const monthsFrom = Effect.fnUntraced(function* (
  period: string,
  months: number
) {
  return DateTime.formatIsoDate(
    DateTime.add(DateTime.makeUnsafe(`${period}-01T00:00:00Z`), { months })
  ).slice(0, 7)
})

// Every period from FIRST_PERIOD to the month before `now`'s in WIB, whose
// reports are being filed, or to the last one read, newest first.
const periodsTo = Effect.fnUntraced(function* (
  now: DateTime.DateTime,
  reads: ReadonlyArray<ReadsRow>
) {
  const due = yield* monthsFrom((yield* wibDateAt(now)).slice(0, 7), -1)
  const lastRead = reads.at(-1)?.period ?? due
  const last = lastRead > due ? lastRead : due
  const periods: Array<string> = []
  for (
    let period = FIRST_PERIOD;
    period <= last;
    period = yield* monthsFrom(period, 1)
  )
    periods.unshift(period)
  return periods
})

const coveredPeriod = Effect.fnUntraced(function* (
  period: string,
  reads: ReadonlyArray<ReadsRow>,
  listed: ReadonlyArray<string> | undefined
) {
  const read = new Set(reads.flatMap(({ companies }) => companies))
  return CoveredPeriod.make({
    period,
    listed: listed?.length ?? null,
    parsed: reads
      .filter(({ outcome }) => outcome === "parsed")
      .flatMap(({ companies }) => companies)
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
  const [readRows = [], listedRows = []] = yield* (yield* HoldingsDb).batch([
    READS,
    LISTED,
  ])
  const reads = yield* decodeRows(ReadsRow)(readRows)
  const listed = new Map(
    (yield* decodeRows(ListedRow)(listedRows)).map(({ period, companies }) => [
      period,
      companies,
    ])
  )
  return yield* Effect.forEach(yield* periodsTo(now, reads), (period) =>
    coveredPeriod(
      period,
      reads.filter((read) => read.period === period),
      listed.get(period)
    )
  )
})
