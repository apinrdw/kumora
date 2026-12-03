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
 * The feeds that only listen, for the map and the Sonar, and `tape`, the
 * handlers of the socket that feeds them: on the live day the page's socket
 * hands each viewer message to `page.apply` and every feed; at today's close
 * a listening socket selecting IHSG and watching `watched` feeds them and
 * `watchlistStores`, the page's stores the watched books read, which the
 * page's socket feeds on the live day; on a past day nothing opens. A newer
 * protocol on either socket outdates every feed and tells `page.outdated`, so
 * no pane reads Live over a socket that closed for good.
 */
export function useMarketFeeds({
  market,
  clock,
  watched,
  watchlistStores,
  page,
}: {
  market: MarketDay
  clock: MarketClock
  watched: ReadonlyArray<StockCode>
  watchlistStores: ReadonlyArray<{
    readonly apply: (message: ViewerDown) => void
  }>
  page: {
    readonly apply: (message: ViewerDown) => void
    readonly outdated: () => void
  }
}) {
  const bubbles = useMarketFlowListener(clock)
  // The Sonar's own readings store, so the page's readout isn't told of
  // each message twice. It never tells the book alerts: the live tape does.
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
  const apply = useCallback(
    (message: ViewerDown) => {
      applyPage(message)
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
  const selection = useMemo(
    () =>
      market === "close" ? { selected: IHSG, watchlist: watched } : undefined,
    [market, watched]
  )
  // A new day or market clock reopens it, for that day's snapshot.
  useViewerSocket(
    selection,
    hearAtClose,
    outdated,
    `${clock.today} ${clock.clockOffset}`
  )
  const tape = useMemo(() => ({ apply, outdated }), [apply, outdated])
  return { bubbles, radar, tape }
}
