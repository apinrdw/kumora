// What a day log shows (components/admin/archive/day-log.tsx): an archive's
// runs by WIB day, which of a day's runs fold away, and which a filter keeps.
// Spec apinrdw/kumora#824, "Day log".
import { type WibDate, wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { RunKind, RunOutcome } from "@/server/archive/run"

/** A run as a day log shows it: its archive words its name and its result. */
export interface DayLogRun {
  readonly kind: RunKind
  // Unique among its kind's runs only.
  readonly id: string
  // As "Archive run".
  readonly name: string
  // An ISO instant.
  readonly startedAt: string
  readonly outcome: RunOutcome
  // As "Stored 1 report".
  readonly result: string
  // Whether it recorded a count above 0.
  readonly didSomething: boolean
}

/** A run the schedule is still to start. */
export interface ScheduledLogRun {
  // As "Archive run".
  readonly name: string
  // An ISO instant.
  readonly at: string
}

export type DayLogFilter = "all" | "archive" | "parse" | "not-complete"

export interface LoggedDay {
  readonly date: WibDate
  readonly today: boolean
  // Today's runs still to come. None on an earlier day.
  readonly scheduled: ReadonlyArray<ScheduledLogRun>
  // Newest first.
  readonly runs: ReadonlyArray<DayLogRun>
  // Those that show while the day's quiet runs are folded.
  readonly shown: ReadonlyArray<DayLogRun>
}

const matches = (run: DayLogRun, filter: DayLogFilter) => {
  switch (filter) {
    case "all":
      return Effect.succeed(true)
    case "archive":
      return Effect.succeed(run.kind === "archive")
    case "parse":
      return Effect.succeed(run.kind !== "archive")
    case "not-complete":
      return Effect.succeed(run.outcome !== "complete")
  }
}

// A quiet run folds: it was complete and did nothing.
const isQuiet = (run: DayLogRun) =>
  Effect.succeed(run.outcome === "complete" && !run.didSomething)

/**
 * The days, newest first, of the `runs`, newest first, that `filter` keeps.
 * Only an earlier day's quiet runs fold, and none under a filter. With no
 * filter, today has its `scheduled` runs, and is a day for them alone too.
 */
export const loggedDays = Effect.fnUntraced(function* (
  runs: ReadonlyArray<DayLogRun>,
  filter: DayLogFilter,
  today: WibDate,
  scheduled: ReadonlyArray<ScheduledLogRun>
) {
  const toCome = filter === "all" ? scheduled : []
  const days = new Map<
    WibDate,
    { runs: Array<DayLogRun>; shown: Array<DayLogRun> }
  >()
  // First, since no run is of a later day.
  if (toCome.length > 0) days.set(today, { runs: [], shown: [] })
  for (const run of runs) {
    if (!(yield* matches(run, filter))) continue
    const date = yield* wibDateAt(DateTime.makeUnsafe(run.startedAt))
    const day = days.get(date) ?? { runs: [], shown: [] }
    days.set(date, day)
    day.runs.push(run)
    if (filter !== "all" || date === today || !(yield* isQuiet(run)))
      day.shown.push(run)
  }
  return [...days].map(([date, day]): LoggedDay => ({
    date,
    today: date === today,
    scheduled: date === today ? toCome : [],
    ...day,
  }))
})
