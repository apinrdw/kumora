import type { StockCode } from "@workspace/client"
import type { ViewerDown, WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useMemo, useState } from "react"

import { useMarketFlowListener } from "@/components/market-bubbles/use-market-flow"
import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { useViewerSocket } from "@/components/market-live/use-viewer-socket"
import { useRadarListener } from "@/components/order-book-radar/use-radar-feed"

import { IHSG } from "./ocean-panes"

// What Market Ocean's market panes show (spec apinrdw/kumora#908, "One
// viewer socket"): the live day, fed by the page's one socket, which the
// live tape owns; today's close, the market shut on the live date, fed by a
// listening socket of their own; or a past day, which they don't show.
export type MarketDay = "live" | "close" | "past"

// The market panes' day, from the URL's recorded `day` and the day the page
// opens at its close while the market is shut, if any.
export const marketDayOf = (
  day: WibDate | undefined,
  closed: WibDate | undefined,
  today: WibDate
): MarketDay => {
  if (day !== undefined) return "past"
  if (closed === undefined) return "live"
  return closed === today ? "close" : "past"
}

/**
 * The feeds that only listen, for the map and the Sonar: `hear` hands each
 * viewer message to every one. On the live day the page's socket calls it;
 * at today's close a listening socket selecting IHSG and watching `watched`
 * does, telling `onNewVersion` of a newer protocol, and feeds
 * `watchlistStores` too, the page's stores the watchlist cards read, which
 * the page's socket feeds on the live day; on a past day nothing opens.
 */
export function useMarketFeeds({
  market,
  today,
  clockOffset,
  watched,
  watchlistStores,
  onNewVersion,
}: {
  market: MarketDay
  today: WibDate
  clockOffset: number
  watched: ReadonlyArray<StockCode>
  watchlistStores: ReadonlyArray<{
    readonly apply: (message: ViewerDown) => void
  }>
  onNewVersion: () => void
}) {
  const bubbles = useMarketFlowListener(today, clockOffset)
  // The Sonar's own readings store, so the page's readout isn't told of
  // each message twice. It never tells the book alerts: the live tape does.
  const [readings] = useState(() => Effect.runSync(makeBookReadingsStore))
  const radar = useRadarListener(readings)
  const hearBubbles = bubbles.hear
  const hearRadar = radar.hear
  const hear = useCallback(
    (message: ViewerDown) => {
      hearBubbles(message)
      hearRadar(message)
    },
    [hearBubbles, hearRadar]
  )
  const hearAtClose = useCallback(
    (message: ViewerDown) => {
      hear(message)
      for (const store of watchlistStores) store.apply(message)
    },
    [hear, watchlistStores]
  )
  const selection = useMemo(
    () =>
      market === "close" ? { selected: IHSG, watchlist: watched } : undefined,
    [market, watched]
  )
  // A new day or market clock reopens it, for that day's snapshot.
  useViewerSocket(
    selection,
    hearAtClose,
    onNewVersion,
    `${today} ${clockOffset}`
  )
  return { bubbles, radar, hear }
}
