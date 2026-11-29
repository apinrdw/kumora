import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

// Whether a search, as a code would contain it, rings a code; undefined for no
// search, which rings none and dims none.
export const searchMatch = (query: string) =>
  Effect.sync(() =>
    query === "" ? undefined : (code: StockCode) => code.includes(query)
  )
export type SearchMatch = Effect.Success<ReturnType<typeof searchMatch>>
