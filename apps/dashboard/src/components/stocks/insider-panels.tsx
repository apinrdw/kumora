import { getRouteApi } from "@tanstack/react-router"
import type { StockCode } from "@workspace/relay"
import { loadServerFn } from "@workspace/server/loader"
import { Effect } from "effect"

import { InsiderTab } from "@/components/stocks/insider-tab"
import type { ReadTrades } from "@/components/stocks/insider-trades"
import { NetBuyingTable } from "@/components/stocks/net-buying"
import { insiderFilterOf, type StockSearch } from "@/lib/stock-search"
import type { InsiderTabRead } from "@/server/ownership-changes/insider-tab"
import { brokerTradesFn } from "@/server/stocks/stocks.functions"

const route = getRouteApi("/_app/stocks/$code")

const readTrades: ReadTrades = (code, filed) =>
  loadServerFn(() => brokerTradesFn({ data: { code, filed } }))

// The Insider tab: its Net buying table, then the stock's ownership changes
// and KSEI moves.
export function InsiderPanels({
  read,
  setSearch,
}: {
  read: InsiderTabRead & {
    readonly code: StockCode
    readonly admin: boolean
  }
  setSearch: (change: StockSearch) => void
}) {
  const search = route.useSearch()
  return (
    <>
      {read.netBuying !== undefined && (
        <NetBuyingTable netBuying={read.netBuying} holder={read.holder} />
      )}
      <InsiderTab
        code={read.code}
        page={read.changes}
        built={read.built}
        admin={read.admin}
        filter={Effect.runSync(insiderFilterOf(search))}
        holder={read.holder}
        setSearch={setSearch}
        readTrades={readTrades}
      />
    </>
  )
}
