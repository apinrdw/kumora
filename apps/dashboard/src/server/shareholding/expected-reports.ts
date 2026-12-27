// Which reports IDX should have published of a kind, when each is due, and
// which the shareholding archive lacks (GLOSSARY.md, "Expected report",
// "Missing report", "Late report"): what the admin page's grids mark Missing
// and late, and when a kind's next report is due. Spec
// apinrdw/kumora#824, "Expected, missing and late reports".
import { isTradingDay, WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import {
  AbsentReport,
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
  // ISO instant; null when no trading calendar reaches it, or IDX's list
  // starts after it (FIRST_LISTED_DAY).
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

const deadlineOn = (date: string) => eveningArchiveRun(WibDate.make(date))

const tradingDayAfter = Effect.fnUntraced(function* (date: string) {
  let day = yield* nextDay(date)
  while (!(yield* isTradingDay(day))) day = yield* nextDay(day)
  return day
})

// The first trading day IDX's list of xlsx reports has a holders-above-5%
// report of. A day before it is held only as a disclosure
// (above-5-disclosures.ts), and no archive run can bring one IDX never
// published, so a missing one is never late.
// Decision: the above-5% list is read from its PDF before the xlsx reports
// (apps/dashboard/docs/adr/0202-the-above-5-list-is-read-from-its-pdf-before-the-xlsx-reports.md)
const FIRST_LISTED_DAY = "2026-05-29"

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
    day < FIRST_LISTED_DAY
      ? Effect.succeed(null)
      : tradingDayAfter(day).pipe(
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
 * later; oldest first. Those through the newest are missing reports.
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
  const absent: Array<Pick<AbsentReport, "date" | "deadline">> = []
  if (first === undefined || newest === undefined) return absent
  const until = through.slice(0, periodLength)
  const last = until > newest ? until : newest
  for (let period = first; period <= last; period = yield* nextPeriod(period))
    if (!holds.has(period) && (yield* expects(period)))
      absent.push({ date: period, deadline: yield* deadline(period) })
  return absent
})

/** What late reports are judged by. */
export interface LateJudgment {
  readonly today: WibDate
  // When the newest archive run that read IDX's list started (runs.ts), epoch
  // ms. Undefined before any.
  readonly listReadAt: number | undefined
}

// A run that read the list and still doesn't hold the report proves it late.
// Any since the deadline does, so the newest is enough, however old the missing
// report.
// Decision: a report is late only once IDX's list was read past its deadline
// (apps/dashboard/docs/adr/0151-a-report-is-late-only-once-idxs-list-was-read-past-its-deadline.md)
const isLate = Effect.fnUntraced(function* (
  deadline: string | null,
  judgment: LateJudgment | null
) {
  return (
    deadline !== null &&
    judgment?.listReadAt !== undefined &&
    judgment.listReadAt >= Date.parse(deadline)
  )
})

// The deadline of the first report after `newest` that isn't late: null when
// the next period has none.
const nextDeadlineOf = Effect.fnUntraced(function* (
  { nextPeriod, expects, deadline }: Expectation,
  newest: string,
  judgment: LateJudgment
) {
  let period = yield* nextPeriod(newest)
  let due = yield* deadline(period)
  while (
    due !== null &&
    (!(yield* expects(period)) || (yield* isLate(due, judgment)))
  ) {
    period = yield* nextPeriod(period)
    due = yield* deadline(period)
  }
  return due
})

// A kind's cells with its missing and late reports', oldest first, and when
// its next report is due, an ISO instant. With no `judgment`, as where no
// schedule runs, nothing is late or due.
const expectedOf = Effect.fnUntraced(function* (
  expectation: Expectation,
  cells: ReadonlyArray<ParseCoverageMonth>,
  judgment: LateJudgment | null
) {
  const held = cells.map(({ date }) => date)
  const newest = [...held].sort().at(-1)?.slice(0, expectation.periodLength)
  if (newest === undefined) return { cells: [], nextDeadline: null }
  const absent = yield* Effect.forEach(
    yield* absentReports(expectation, held, judgment?.today),
    ({ date, deadline }) =>
      Effect.map(isLate(deadline, judgment), (late) =>
        AbsentReport.make({ date, state: "missing", deadline, late })
      )
  )
  const all: Array<ParseCoverageCell> = [
    ...cells,
    ...absent.filter(({ date, late }) => late || date < newest),
  ]
  return {
    cells: all.sort((a, b) => (a.date < b.date ? -1 : 1)),
    nextDeadline:
      judgment === null
        ? null
        : yield* nextDeadlineOf(expectation, newest, judgment),
  }
})

/** Holders above 5%'s parse coverage, its missing and late days among its
 * cells, month by day, and when its next report is due. */
export const expectedByDay = Effect.fnUntraced(function* (
  held: ReadonlyArray<ParseCoverageMonth>,
  judgment: LateJudgment | null
) {
  const { cells, nextDeadline } = yield* expectedOf(
    DAILY_REPORTS,
    held,
    judgment
  )
  return { parseCoverage: yield* parseCoverageByDay(cells), nextDeadline }
})

/** A monthly kind's parse coverage, its missing and late months among its
 * cells, year by month, and when its next report is due. */
export const expectedByMonth = Effect.fnUntraced(function* (
  held: ReadonlyArray<ParseCoverageMonth>,
  judgment: LateJudgment | null
) {
  const { cells, nextDeadline } = yield* expectedOf(
    MONTHLY_REPORTS,
    held,
    judgment
  )
  return { parseCoverage: yield* parseCoverageByMonth(cells), nextDeadline }
})
