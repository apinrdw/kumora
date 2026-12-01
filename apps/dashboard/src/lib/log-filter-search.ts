// What an archive's admin page reads from its URL: its log's filter, left
// out at its default, All. The Shareholding and KSEI archives' day logs and
// the Disclosures page's run log each have their own filters.
import { Effect, type Schema } from "effect"

import { field } from "./search-field"

/** A log's filter in its page's search: `Kept` are its filters besides All. */
export interface LogFilterSearch<Kept extends string> {
  // Absent for All.
  readonly runs?: Kept | undefined
}

/** Keeps the filter if it is one of `Filter`'s, and drops anything else. */
export const parseLogFilterSearch = Effect.fnUntraced(function* <
  Kept extends string,
>(Filter: Schema.Decoder<Kept | "all">, raw: Record<string, unknown>) {
  return yield* logFilterSearch<Kept>((yield* field(Filter, raw.runs)) ?? "all")
})

// The search that shows `filter`.
export const logFilterSearch = <Kept extends string>(filter: Kept | "all") =>
  Effect.succeed<LogFilterSearch<Kept>>({
    // Set `undefined`: the router lays the validated search over the raw one,
    // which would keep it.
    runs: filter === "all" ? undefined : filter,
  })

export const logFilterOf = <Kept extends string>({
  runs,
}: LogFilterSearch<Kept>) => Effect.succeed<Kept | "all">(runs ?? "all")
