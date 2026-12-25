// How the Disclosures page names and groups its disclosure days: by year,
// newest first, and month (spec apinrdw/kumora#854, "Days").
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { count } from "@/lib/format"
import type {
  DisclosureCoverage,
  DisclosureCoverageState,
} from "@/server/disclosures/coverage"

type CoverageMonth = DisclosureCoverage["months"][number]
export type CoverageDay = NonNullable<CoverageMonth["days"][number]>

// A WIB date names its own calendar day: read it at UTC midnight.
const DAY_NAME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})
const MONTH_NAME = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})
const MONTH_ABBR = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
})

/** Jan to Dec. */
export const MONTH_ABBRS = Array.from({ length: 12 }, (_, month) =>
  MONTH_ABBR.format(Date.UTC(2023, month))
)

const atMidnight = (date: string) =>
  Effect.sync(() => new Date(`${date}T00:00:00Z`))

/** 4 July 2023 */
export const disclosureDayName = (date: WibDate) =>
  Effect.map(atMidnight(date), (at) => DAY_NAME.format(at))

/** July 2023 */
export const disclosureMonthName = (date: WibDate) =>
  Effect.map(atMidnight(date), (at) => MONTH_NAME.format(at))

export interface DisclosureMonth {
  // YYYY-MM.
  readonly month: string
  // July 2023, and Jul.
  readonly name: string
  readonly abbr: string
  // Its place in MONTH_ABBRS, from 1.
  readonly number: number
  // The cells before its first day in weeks from Monday.
  readonly offset: number
  readonly days: ReadonlyArray<CoverageDay | null>
  // `1 of 29 days complete, 1 incomplete, 27 not yet listed`.
  readonly counts: string
  // The state its cell is marked by, of its worst day.
  readonly worst: DisclosureCoverageState
  // Its days complete: `28/30`, or `30` when all are.
  readonly figures: string
}

export interface DisclosureYear {
  readonly year: string
  readonly complete: number
  readonly total: number
  // January's first.
  readonly months: ReadonlyArray<DisclosureMonth>
}

const countOf = (
  days: ReadonlyArray<CoverageDay>,
  state: DisclosureCoverageState
) => Effect.sync(() => days.filter((day) => day.state === state).length)

// The states a month's cell may show, worst first.
const WORST_FIRST = ["stuck", "incomplete", "recent"] as const

// The worst state of `days`. A day not yet listed is, beside listed days,
// part of the backfill left, so incomplete, or one of the recent days.
const worstOf = Effect.fnUntraced(function* (
  days: ReadonlyArray<CoverageDay>,
  recentFrom: WibDate
) {
  if (days.every(({ state }) => state === "not-listed")) return "not-listed"
  const states = new Set(
    days.map(({ date, state }) => {
      if (state !== "not-listed") return state
      return date < recentFrom ? "incomplete" : "recent"
    })
  )
  return WORST_FIRST.find((state) => states.has(state)) ?? "complete"
})

const monthOf = Effect.fnUntraced(function* (
  { month, days }: CoverageMonth,
  recentFrom: WibDate
) {
  const first = yield* atMidnight(`${month}-01`)
  const held = days.filter((day) => day !== null)
  const complete = yield* countOf(held, "complete")
  const rest = [
    [yield* countOf(held, "stuck"), "stuck"],
    [yield* countOf(held, "recent"), "recent"],
    [yield* countOf(held, "incomplete"), "incomplete"],
    [yield* countOf(held, "not-listed"), "not yet listed"],
  ] as const
  const ofDays = yield* count(held.length, "day", "days")
  return {
    month,
    name: MONTH_NAME.format(first),
    abbr: MONTH_ABBR.format(first),
    number: first.getUTCMonth() + 1,
    offset: (first.getUTCDay() + 6) % 7,
    days,
    counts: [
      `${complete} of ${ofDays} complete`,
      ...rest.flatMap(([n, label]) => (n === 0 ? [] : [`${n} ${label}`])),
    ].join(", "),
    worst: yield* worstOf(held, recentFrom),
    figures:
      complete === held.length
        ? String(complete)
        : `${complete}/${held.length}`,
  } satisfies DisclosureMonth
})

/** Each year of the coverage, newest first, with its months. */
export const disclosureYears = Effect.fnUntraced(function* ({
  months,
  recentFrom,
}: DisclosureCoverage) {
  const years = new Map<string, Array<CoverageMonth>>()
  for (const month of months) {
    const year = month.month.slice(0, 4)
    years.set(year, [...(years.get(year) ?? []), month])
  }
  return yield* Effect.forEach(
    [...years].reverse(),
    Effect.fnUntraced(function* ([year, ofYear]) {
      const days = ofYear.flatMap((month) =>
        month.days.filter((day) => day !== null)
      )
      return {
        year,
        complete: yield* countOf(days, "complete"),
        total: days.length,
        months: yield* Effect.forEach(ofYear, (month) =>
          monthOf(month, recentFrom)
        ),
      } satisfies DisclosureYear
    })
  )
})
