import type { Answered, StockCode } from "@workspace/client"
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
 * The page's one viewer socket and the listeners for the map and the Sonar
 * that hear it. On the live day it selects `selected` and watches `watched`,
 * and hands each message to `page.apply`, a snapshot with what it answers
 * (use-viewer-socket.ts), and to every listener; at today's close
 * it selects IHSG, watches `watched` and feeds the listeners and
 * `watchlistStores`, the page's stores the watched books read, which
 * `page.apply` feeds on the live day; on a past day nothing opens. A newer
 * protocol outdates every listener and tells `page.outdated`, so no pane
 * reads Live over a socket that closed for good.
 */
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
export function useMarketListeners({
  market,
  clock,
  selected,
  watched,
  watchlistStores,
  page,
}: {
  market: MarketDay
  clock: MarketClock
  selected: StockCode
  watched: ReadonlyArray<StockCode>
  watchlistStores: ReadonlyArray<{
    readonly apply: (message: ViewerDown) => void
  }>
  page: {
    readonly apply: (
      message: ViewerDown,
      answered: Answered | undefined
    ) => void
    readonly outdated: () => void
  }
}) {
  const bubbles = useMarketFlowListener(clock)
  // The Sonar's own readings store, so the page's readout isn't told of
  // each message twice. It never tells the book alerts: the page feed does.
  const [readings] = useState(() => Effect.runSync(makeBookReadingsStore))
  const radar = useRadarListener(readings)
  const { hear: hearBubbles, outdated: bubblesOutdated } = bubbles
  const { hear: hearRadar, outdated: radarOutdated } = radar
  const { apply: applyPage, outdated: pageOutdated } = page
  const hear = useCallback(
    (message: ViewerDown) => {
      hearBubbles(message)
      hearRadar(message)
    },
    [hearBubbles, hearRadar]
  )
  const outdated = useCallback(() => {
    bubblesOutdated()
    radarOutdated()
    pageOutdated()
  }, [bubblesOutdated, radarOutdated, pageOutdated])
  const hearLive = useCallback(
    (message: ViewerDown, answered: Answered | undefined) => {
      applyPage(message, answered)
      hear(message)
    },
    [applyPage, hear]
  )
  const hearAtClose = useCallback(
    (message: ViewerDown) => {
      hear(message)
      for (const store of watchlistStores) store.apply(message)
    },
    [hear, watchlistStores]
  )
  const selection = useMemo(() => {
    if (market === "live") return { selected, watchlist: watched }
    if (market === "close") return { selected: IHSG, watchlist: watched }
    return undefined
  }, [market, selected, watched])
  // A new day or market clock reopens it, for that day's snapshot.
  useViewerSocket(
    selection,
    market === "live" ? hearLive : hearAtClose,
    outdated,
    `${clock.today} ${clock.clockOffset}`
  )
  return { bubbles, radar }
}
