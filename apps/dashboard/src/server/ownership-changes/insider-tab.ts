// The Insider tab's whole read: a page of the list (stock-page.ts), which its
// filters and paging pick, and insider net buying above it (net-buying.ts),
// which only the holder filter changes, to that holder's own.
// Each of the page's rows says what net buying counted
// of it, from the answer the figures come from.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { HolderKey } from "@/domain/holdings"
import type { Counting } from "@/domain/net-buying"
import {
  type InsiderFilter,
  type PageKey,
  reportKey,
} from "@/domain/ownership-changes"

import { decodeRows } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { stockNetBuying } from "./net-buying.ts"
import {
  type InsiderRow,
  type OwnershipChangesPage,
  stockOwnershipChanges,
} from "./stock-page.ts"

const Named = Schema.Struct({ holder: Schema.String })

// The name of the holder of `key` as `code`'s newest report of it spells it,
// so it is the same on every page and whatever the other filters keep;
// the key itself when the stock has none.
const holderName = Effect.fnUntraced(function* (
  code: StockCode,
  key: HolderKey | undefined
) {
  if (key === undefined) return undefined
  const [named = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT h.holder FROM ownership_change_holder h
        JOIN ownership_change c USING (disclosure_key)
        WHERE h.holder_key = ? AND c.stock_code = ?
        ORDER BY c.published_at DESC, disclosure_key DESC, h.number LIMIT 1`,
      params: [key, code],
    },
  ])
  return (yield* decodeRows(Named)(named))[0]?.holder ?? key
})

// A row of the list, with what net buying counted of it: none for a report
// that read leaves out (net-buying.ts), which nothing judged.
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
  const [changes, net, holder] = yield* Effect.all(
    [
      stockOwnershipChanges(code, page, filter),
      stockNetBuying(code, today, filter.holder),
      holderName(code, filter.holder),
    ],
    { concurrency: "unbounded" }
  )
  const countings = new Map<string, Counting>()
  for (const { report, counting } of net?.reports ?? [])
    countings.set(yield* reportKey(report.disclosure, report.number), counting)
  return {
    changes: {
      ...changes,
      rows: yield* Effect.forEach(changes.rows, (row) =>
        Effect.map(reportKey(row.disclosure, row.number), (key) => ({
          ...row,
          counting: countings.get(key),
        }))
      ),
    } satisfies InsiderTabPage,
    netBuying: net?.figures,
    holder,
  }
})
export type InsiderTabRead = Effect.Success<ReturnType<typeof insiderTab>>
