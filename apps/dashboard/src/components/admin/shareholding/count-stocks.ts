// What counts the stocks of each parsed kind's report, for an opened cell.
import { loadServerFn } from "@workspace/server/loader"

import type { CountStocks } from "@/components/admin/archive/stocks-parsed"
import { shareholdingStocksParsedFn } from "@/server/admin/shareholding.functions"
import type { ParsedKind } from "@/server/shareholding/kind"

// A plain function, not an Effect: it runs once per kind at module load, and
// only makes the kind's count, which is the Effect.
const countOf =
  (kind: ParsedKind): CountStocks =>
  (date) =>
    loadServerFn(() => shareholdingStocksParsedFn({ data: { kind, date } }))

export const COUNT_STOCKS = {
  "above-5": countOf("above-5"),
  "above-1": countOf("above-1"),
  "investor-type": countOf("investor-type"),
  "investor-classification": countOf("investor-classification"),
} as const satisfies Record<ParsedKind, CountStocks>
