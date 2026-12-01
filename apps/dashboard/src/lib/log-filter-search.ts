// What an archive's admin page reads from its URL: its log's filter, left
// out at its default, All. The Shareholding archive's day log and the
// Disclosures page's run log each have their own filters.
import { Effect, type Schema } from "effect"

import { field } from "./search-field"

/** A log's search: `Kept` are its filters besides All. */
export interface DayLogSearch<Kept extends string> {
  // Absent for All.
  readonly runs?: Kept | undefined
}

/** Keeps the filter if it is one of `Filter`'s, and drops anything else. */
export const parseDayLogSearch = Effect.fnUntraced(function* <
  Kept extends string,
>(Filter: Schema.Decoder<Kept | "all">, raw: Record<string, unknown>) {
  return yield* dayLogSearch<Kept>((yield* field(Filter, raw.runs)) ?? "all")
})

// The search that shows `filter`.
export const dayLogSearch = <Kept extends string>(filter: Kept | "all") =>
  Effect.succeed<DayLogSearch<Kept>>({
    // Set `undefined`: the router lays the validated search over the raw one,
    // which would keep it.
    runs: filter === "all" ? undefined : filter,
  })

export const dayLogFilterOf = <Kept extends string>({
  runs,
}: DayLogSearch<Kept>) => Effect.succeed<Kept | "all">(runs ?? "all")
