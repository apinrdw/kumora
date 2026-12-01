// How far the disclosure archive reaches: each disclosure day from IDX's
// first to today in WIB, complete, recent, incomplete or not yet listed, the
// earliest day it holds a disclosure of, and how much backfill is left (specs
// apinrdw/kumora#715 and #854, tickets #718 and #855).
import { WibDate, wibDateAt } from "@workspace/relay"
import type { DateTime } from "effect"
import { Effect, Schema } from "effect"

import { bothReads, mapRead } from "../archive/page-read.ts"
import {
  dayAfter,
  dayBefore,
  FIRST_DISCLOSURE_DAY,
  RECENT_DAYS,
} from "./disclosure-day.ts"
import {
  earliestDayRead,
  type ListedDay,
  listedDaysRead,
} from "./disclosure-index.ts"

// complete: no run lists the day again. recent: a run listed it, and it is
// in the last RECENT_DAYS, so every run lists it again. incomplete: a run
// listed it, it is older than those, and it wasn't listed after it ended or
// has attachments waiting. not-listed: no run has listed it yet.
export const DisclosureCoverageState = Schema.Literals([
  "complete",
  "recent",
  "incomplete",
  "not-listed",
])
export type DisclosureCoverageState = typeof DisclosureCoverageState.Type

const DisclosureCoverageDay = Schema.Struct({
  date: WibDate,
  state: DisclosureCoverageState,
  // Its attachments waiting to be stored.
  waiting: Schema.Number,
})
type DisclosureCoverageDay = typeof DisclosureCoverageDay.Type

const DisclosureCoverage = Schema.Struct({
  // The oldest disclosure day the archive holds a version of; null before
  // it holds any.
  earliestDay: Schema.NullOr(WibDate),
  // The first of the last RECENT_DAYS days.
  recentFrom: WibDate,
  // Days in each state, from FIRST_DISCLOSURE_DAY to today.
  complete: Schema.Number,
  recent: Schema.Number,
  incomplete: Schema.Number,
  notListed: Schema.Number,
  // The days older than the recent ones that aren't complete.
  backfillLeft: Schema.Number,
  // A row per month from FIRST_DISCLOSURE_DAY's to today's, oldest first,
  // each with its days from the 1st; null before FIRST_DISCLOSURE_DAY, and
  // none past today.
  months: Schema.Array(
    Schema.Struct({
      month: Schema.String,
      days: Schema.Array(Schema.NullOr(DisclosureCoverageDay)),
    })
  ),
})
export type DisclosureCoverage = typeof DisclosureCoverage.Type

// The most bytes the coverage may take as JSON in the admin page's load: it
// grows by a day's ~55 bytes a day, ~68 KB on 2026-11-26, so this holds
// until about 2036. Its ArchiveDb read is a row a listed day too.
export const MAX_COVERAGE_BYTES = 256 * 1024

// The first of the RECENT_DAYS days to `today`.
export const recentFromOn = Effect.fnUntraced(function* (today: WibDate) {
  let day = today
  for (let back = 1; back < RECENT_DAYS; back += 1) day = yield* dayBefore(day)
  return day
})

// The state of `day`, from its row in the index, if a run has listed it.
export const dayStateOf = Effect.fnUntraced(function* (
  day: WibDate,
  row: Pick<ListedDay, "complete_at"> | undefined,
  recentFrom: WibDate
): Effect.fn.Return<DisclosureCoverageState> {
  if (row === undefined) return "not-listed"
  if (day >= recentFrom) return "recent"
  return row.complete_at === null ? "incomplete" : "complete"
})

const coverageOf = Effect.fnUntraced(function* (
  listed: ReadonlyArray<ListedDay>,
  earliestDay: WibDate | null,
  now: DateTime.DateTime
) {
  const today = yield* wibDateAt(now)
  const recentFrom = yield* recentFromOn(today)
  const byDay = new Map(listed.map((row) => [row.day, row]))
  const counts = { complete: 0, recent: 0, incomplete: 0, notListed: 0 }
  let backfillLeft = 0
  const months = new Map<string, Array<DisclosureCoverageDay | null>>()
  for (
    let date = FIRST_DISCLOSURE_DAY;
    date <= today;
    date = yield* dayAfter(date)
  ) {
    const row = byDay.get(date)
    const state = yield* dayStateOf(date, row, recentFrom)
    counts[state === "not-listed" ? "notListed" : state] += 1
    if (date < recentFrom && state !== "complete") backfillLeft += 1
    const days = months.get(date.slice(0, 7)) ?? []
    days[Number(date.slice(8, 10)) - 1] = {
      date,
      state,
      waiting: row?.waiting ?? 0,
    }
    months.set(date.slice(0, 7), days)
  }
  return DisclosureCoverage.make({
    earliestDay,
    recentFrom,
    ...counts,
    backfillLeft,
    months: [...months].map(([month, days]) => ({
      month,
      // Array.from fills a sparse array's holes with undefined.
      days: Array.from(days, (day) => day ?? null),
    })),
  })
})

// The coverage up to `now`'s day in WIB, as a part of the admin page's read.
export const disclosureCoverage = (now: DateTime.DateTime) =>
  mapRead(
    bothReads(listedDaysRead(FIRST_DISCLOSURE_DAY), earliestDayRead),
    ([listed, earliest]) => coverageOf(listed, earliest, now)
  )
