// The Insider tab's whole read: a page of the list (stock-page.ts), which its
// filters and paging pick, and insider net buying above it (net-buying.ts),
// which neither changes. Each of the page's rows says what net buying counted
// of it, from the answer the figures come from.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { Counting } from "@/domain/net-buying"
import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"

import { stockNetBuying } from "./net-buying.ts"
import {
  type InsiderRow,
  type OwnershipChangesPage,
  stockOwnershipChanges,
} from "./stock-page.ts"

// A row of the list, with what net buying counted of it: none for a report
// past the read's row budget, which nothing judged.
export interface InsiderTabRow extends InsiderRow {
  readonly counting: Counting | undefined
}
export interface InsiderTabPage extends Omit<OwnershipChangesPage, "rows"> {
  readonly rows: ReadonlyArray<InsiderTabRow>
}

export const insiderTab = Effect.fnUntraced(function* (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter,
  today: WibDate
) {
  const [changes, net] = yield* Effect.all(
    [stockOwnershipChanges(code, page, filter), stockNetBuying(code, today)],
    { concurrency: "unbounded" }
  )
  const countings = new Map<string, Counting>(
    net?.reports.map(({ report, counting }) => [
      `${report.disclosure} ${report.number}`,
      counting,
    ])
  )
  return {
    changes: {
      ...changes,
      rows: changes.rows.map((row) => ({
        ...row,
        counting: countings.get(`${row.disclosure} ${row.number}`),
      })),
    } satisfies InsiderTabPage,
    netBuying: net?.figures,
  }
})
export type InsiderTabRead = Effect.Success<ReturnType<typeof insiderTab>>
