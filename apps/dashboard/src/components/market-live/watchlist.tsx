import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { KStatusPill } from "@/components/k/status-pill"
import { FEED_LABEL } from "@/lib/feed-label"

import { useDayStateFallback, type DayStateStore } from "./day-state-store"
import { useMergedStale } from "./market-conditions"
import { StockCodePicker } from "@/components/stock-code-picker"
import type { StockCodeList } from "@/components/use-stock-code-list"

// The width the header's picker and any field beside it share.
export const WATCHLIST_FIELD = "w-[180px] min-w-0"

/**
 * A watchlist pane's frame: the "Watchlist" heading, Stale while both feeds
 * are down, Ajaib when `store`'s figures are its fallback, the pane's own
 * `controls`, and a picker that adds a code; under it the empty prompt, or
 * `children` given whether the figures are stale, which then stay, dimmed.
 * `className` and `headerClassName` add to the section's and the header's.
 */
export function WatchlistFrame({
  codes,
  list,
  store,
  onAdd,
  controls,
  className,
  headerClassName,
  children,
}: {
  codes: ReadonlyArray<StockCode>
  list: StockCodeList
  store: DayStateStore
  onAdd: (code: StockCode) => void
  controls?: ReactNode
  className?: string
  headerClassName?: string
  children: (stale: boolean) => ReactNode
}) {
  const fallback = useDayStateFallback(store)
  const stale = useMergedStale()
  return (
    <section
      aria-label="Watchlist"
      data-stale={stale || undefined}
      className={cn("flex flex-col gap-2", className)}
    >
      <header className={cn("flex items-center", headerClassName)}>
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          Watchlist
          {stale && <KStatusPill status="stale" />}
        </h2>
        {fallback && (
          <span
            className="text-warning ring-warning/40 rounded-xs px-1 text-[11px] ring-1"
            title={`${FEED_LABEL.Stockbit}'s live prices are lost: figures from ${FEED_LABEL.Ajaib} and the merged tape.`}
          >
            {FEED_LABEL.Ajaib}
          </span>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {controls}
          <StockCodePicker
            list={list}
            label="Add code…"
            placeholder="Add code…"
            onPick={onAdd}
            className={WATCHLIST_FIELD}
          />
        </div>
      </header>
      {codes.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-muted-foreground">
          No codes yet. Add one above.
        </p>
      ) : (
        children(stale)
      )}
    </section>
  )
}
