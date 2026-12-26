// The Insider tab's whole read: a page of the list (stock-page.ts), which its
// filters and paging pick, and insider net buying above it (net-buying.ts),
// which neither changes.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"

import { stockNetBuying } from "./net-buying.ts"
import { stockOwnershipChanges } from "./stock-page.ts"

export const insiderTab = (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter,
  today: WibDate
) =>
  Effect.all(
    {
      changes: stockOwnershipChanges(code, page, filter),
      netBuying: stockNetBuying(code, today),
    },
    { concurrency: "unbounded" }
  )
export type InsiderTabRead = Effect.Success<ReturnType<typeof insiderTab>>
