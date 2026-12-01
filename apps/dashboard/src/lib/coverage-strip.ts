// The slots of a report kind's coverage strip
// (components/admin/archive/coverage-strip.tsx): its last trading days or
// months up to its newest held one, oldest first. A trading day or month it
// holds nothing of between its first and newest is an empty slot.
import { isTradingDay, WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type {
  DailyParseCoverage,
  ParseCoverage,
  ParseCoverageMonth,
} from "@/server/holdings/parse-coverage"

export interface StripSlot {
  // The trading day, YYYY-MM-DD, or the month, YYYY-MM.
  readonly date: string
  // Null where no report is held.
  readonly cell: ParseCoverageMonth | null
}

const STRIP_DAYS = 23
const STRIP_MONTHS = 12

// The period before `date`: the day before a YYYY-MM-DD, the month before a
// YYYY-MM.
const dayBefore = Effect.fnUntraced(function* (date: string) {
  return DateTime.formatIsoDate(
    DateTime.subtract(DateTime.makeUnsafe(date), { days: 1 })
  )
})
const monthBefore = Effect.fnUntraced(function* (month: string) {
  return (yield* dayBefore(`${month}-01`)).slice(0, 7)
})

// The last `most` slots to the newest of `held`, walking back by `before`.
// Where nothing is held, a slot stands if `expected`.
const stripOf = Effect.fnUntraced(function* (
  held: ReadonlyMap<string, ParseCoverageMonth>,
  most: number,
  before: (date: string) => Effect.Effect<string>,
  expected: (date: string) => Effect.Effect<boolean>
) {
  const dates = [...held.keys()].sort()
  const first = dates.at(0)
  let date = dates.at(-1)
  const slots: Array<StripSlot> = []
  while (
    date !== undefined &&
    first !== undefined &&
    date >= first &&
    slots.length < most
  ) {
    const cell = held.get(date) ?? null
    if (cell !== null || (yield* expected(date))) slots.push({ date, cell })
    date = yield* before(date)
  }
  return slots.reverse()
})

// A year IDX hasn't published has no calendar: none of its days is expected,
// so only the days held show.
const isExpectedDay = (date: string) =>
  isTradingDay(WibDate.make(date)).pipe(
    Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(false))
  )

/** A daily kind's last 23 trading days. */
export const dayStrip = (coverage: DailyParseCoverage) =>
  stripOf(
    new Map(
      coverage.flatMap(({ days }) =>
        days.flatMap((cell) =>
          cell === null ? [] : [[cell.date, cell] as const]
        )
      )
    ),
    STRIP_DAYS,
    dayBefore,
    isExpectedDay
  )

/** A monthly kind's last 12 months. */
export const monthStrip = (coverage: ParseCoverage) =>
  stripOf(
    new Map(
      coverage.flatMap(({ months }) =>
        months.flatMap((cell) =>
          cell === null ? [] : [[cell.date.slice(0, 7), cell] as const]
        )
      )
    ),
    STRIP_MONTHS,
    monthBefore,
    () => Effect.succeed(true)
  )
