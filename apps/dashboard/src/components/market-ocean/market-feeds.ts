import type { StockCode } from "@workspace/client"
import { IHSG, type ViewerDown } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useMemo, useState } from "react"

import {
  useMarketFlowListener,
  type MarketClock,
} from "@/components/market-bubbles/use-market-flow"
import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import type { MarketDay } from "@/components/market-live/selected-code-day"
import { useViewerSocket } from "@/components/market-live/use-viewer-socket"
import { useRadarListener } from "@/components/order-book-radar/use-radar-feed"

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
  clock,
  watched,
  watchlistStores,
  onNewVersion,
}: {
  market: MarketDay
  clock: MarketClock
  watched: ReadonlyArray<StockCode>
  watchlistStores: ReadonlyArray<{
    readonly apply: (message: ViewerDown) => void
  }>
  onNewVersion: () => void
}) {
  const bubbles = useMarketFlowListener(clock)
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
    `${clock.today} ${clock.clockOffset}`
  )
  return { bubbles, radar, hear }
}
