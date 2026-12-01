// What an archive's admin page reads from its URL: its day log's filter, left
// out at its default, All.
import { Effect } from "effect"

import { DayLogFilter } from "./day-log"
import { field } from "./search-field"

export interface DayLogSearch {
  // Absent for All.
  readonly runs?: Exclude<DayLogFilter, "all"> | undefined
}

/** Keeps the filter if it parses, and drops anything else. */
export const parseDayLogSearch = Effect.fnUntraced(function* (
  raw: Record<string, unknown>
) {
  return yield* dayLogSearch((yield* field(DayLogFilter, raw.runs)) ?? "all")
})

// The search that shows `filter`.
export const dayLogSearch = (filter: DayLogFilter) =>
  Effect.succeed<DayLogSearch>({
    // Set `undefined`: the router lays the validated search over the raw one,
    // which would keep it.
    runs: filter === "all" ? undefined : filter,
  })

export const dayLogFilterOf = ({ runs }: DayLogSearch) =>
  Effect.succeed<DayLogFilter>(runs ?? "all")
