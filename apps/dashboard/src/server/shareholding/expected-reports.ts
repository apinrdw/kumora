// Which reports IDX should have published of a kind, when each is due, and
// which the shareholding archive lacks (GLOSSARY.md, "Expected report",
// "Missing report"): what the admin page's grids mark Missing. Spec
// apinrdw/kumora#824, "Expected, missing and late reports".
import { isTradingDay, WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import {
  MissingReport,
  type ParseCoverageCell,
  type ParseCoverageMonth,
  parseCoverageByDay,
  parseCoverageByMonth,
} from "../holdings/parse-coverage.ts"
import { eveningArchiveRun } from "./schedule.ts"

// How often a kind is published. A period is a day (YYYY-MM-DD) or a month
// (YYYY-MM): what a report date starts with.
interface Expectation {
  readonly periodLength: 7 | 10
  readonly nextPeriod: (period: string) => Effect.Effect<string>
  // Whether IDX should publish a report of the period.
  readonly expects: (period: string) => Effect.Effect<boolean>
  // The start of the archive run the period's report should be held by, an
  // ISO instant; null when no trading calendar reaches it.
  readonly deadline: (period: string) => Effect.Effect<string | null>
}

const nextDay = Effect.fnUntraced(function* (date: string) {
  return WibDate.make(
    DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(date), { days: 1 }))
  )
})

const nextMonth = Effect.fnUntraced(function* (month: string) {
  return DateTime.formatIsoDate(
    DateTime.add(DateTime.makeUnsafe(`${month}-01`), { months: 1 })
  ).slice(0, 7)
})

const deadlineOn = Effect.fnUntraced(function* (date: string) {
  return DateTime.formatIso(yield* eveningArchiveRun(WibDate.make(date)))
})

const tradingDayAfter = Effect.fnUntraced(function* (date: string) {
  let day = yield* nextDay(date)
  while (!(yield* isTradingDay(day))) day = yield* nextDay(day)
  return day
})

/**
 * Holders above 5%: a report each trading day. A year IDX hasn't published
 * has no calendar, so nothing is expected of it.
 */
export const DAILY_REPORTS: Expectation = {
  periodLength: 10,
  nextPeriod: nextDay,
  expects: (day) =>
    isTradingDay(WibDate.make(day)).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(false))
    ),
  deadline: (day) =>
    tradingDayAfter(day).pipe(
      Effect.flatMap(tradingDayAfter),
      Effect.flatMap(deadlineOn),
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(null))
    ),
}

/**
 * The other kinds: a report each calendar month, whichever date it bears.
 * Never by the trading calendar, which starts after the first of them.
 */
export const MONTHLY_REPORTS: Expectation = {
  periodLength: 7,
  nextPeriod: nextMonth,
  expects: () => Effect.succeed(true),
  deadline: (month) =>
    nextMonth(month).pipe(Effect.flatMap((next) => deadlineOn(`${next}-07`))),
}

/**
 * The expected reports lacking from `held`, report dates in any order, from
 * the first of them through the newest, or through `through` (YYYY-MM-DD) if
 * later; oldest first. Those through the newest are the missing reports.
 */
export const absentReports = Effect.fnUntraced(function* (
  { periodLength, nextPeriod, expects, deadline }: Expectation,
  held: ReadonlyArray<string>,
  through = ""
) {
  const holds = new Set(held.map((date) => date.slice(0, periodLength)))
  const periods = [...holds].sort()
  const first = periods.at(0)
  const newest = periods.at(-1)
  const absent: Array<MissingReport> = []
  if (first === undefined || newest === undefined) return absent
  const until = through.slice(0, periodLength)
  const last = until > newest ? until : newest
  for (let period = first; period <= last; period = yield* nextPeriod(period))
    if (!holds.has(period) && (yield* expects(period)))
      absent.push(
        MissingReport.make({
          date: period,
          state: "missing",
          deadline: yield* deadline(period),
        })
      )
  return absent
})

// A kind's cells and its missing reports', oldest first.
const withMissing = Effect.fnUntraced(function* (
  expectation: Expectation,
  cells: ReadonlyArray<ParseCoverageMonth>
) {
  const missing = yield* absentReports(
    expectation,
    cells.map(({ date }) => date)
  )
  const all: Array<ParseCoverageCell> = [...cells, ...missing]
  return all.sort((a, b) => (a.date < b.date ? -1 : 1))
})

/** Holders above 5%'s cells, its missing days among them, month by day. */
export const expectedByDay = (cells: ReadonlyArray<ParseCoverageMonth>) =>
  withMissing(DAILY_REPORTS, cells).pipe(Effect.flatMap(parseCoverageByDay))

/** A monthly kind's cells, its missing months among them, year by month. */
export const expectedByMonth = (cells: ReadonlyArray<ParseCoverageMonth>) =>
  withMissing(MONTHLY_REPORTS, cells).pipe(Effect.flatMap(parseCoverageByMonth))
