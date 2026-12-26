// The Insider tab's whole read: a page of the list (stock-page.ts), which its
// filters and paging pick, and insider net buying above it (net-buying.ts),
// which only the holder filter changes, to that holder's own.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { HolderKey } from "@/domain/holdings"
import type { InsiderFilter, PageKey } from "@/domain/ownership-changes"

import { decodeRows } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { stockNetBuying } from "./net-buying.ts"
import { stockOwnershipChanges } from "./stock-page.ts"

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

export const insiderTab = (
  code: StockCode,
  page: PageKey | undefined,
  filter: InsiderFilter,
  today: WibDate
) =>
  Effect.all(
    {
      changes: stockOwnershipChanges(code, page, filter),
      netBuying: stockNetBuying(code, today, filter.holder),
      holder: holderName(code, filter.holder),
    },
    { concurrency: "unbounded" }
  )
export type InsiderTabRead = Effect.Success<ReturnType<typeof insiderTab>>
