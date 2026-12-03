import type { StockCode, ViewerDown } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useMemo, useState } from "react"

import { makeBookReadingsStore } from "@/components/market-live/book-readings-store"
import { useSpecialBoard } from "@/components/market-live/use-special-board"
import { EventFeed } from "@/components/order-book-radar/event-feed"
import { Halves } from "@/components/order-book-radar/scanner"
import { Toolbar } from "@/components/order-book-radar/toolbar"
import { useRadarListener } from "@/components/order-book-radar/use-radar-feed"
import { useRadarSettings } from "@/components/order-book-radar/use-radar-settings"
import {
  useRanking,
  useScannerCodes,
} from "@/components/order-book-radar/use-ranking"
import type { MarketEvent } from "@/lib/order-flow-events"
import { coverageNote } from "@/lib/order-book-radar"

type Radar = ReturnType<typeof useRadarListener>

/**
 * The Sonar's listener on the page's viewer socket: `hear` hands each
 * message to `apply`, the rest of the page's, then to the Sonar. Its own
 * readings store, so the page's readout isn't told of each message twice.
 * The book alerts stay with the socket's owner, which tells them once.
 */
export function useOceanRadar(apply: (message: ViewerDown) => void) {
  const [readings] = useState(() => Effect.runSync(makeBookReadingsStore))
  const radar = useRadarListener(readings)
  const { hear: listen } = radar
  const hear = useCallback(
    (message: ViewerDown) => {
      apply(message)
      listen(message)
    },
    [apply, listen]
  )
  return { radar, hear }
}

/**
 * Market Ocean's Order Book Sonar (apinrdw/kumora#913): the scanner's
 * toolbar, the Bid-heavy and Offer-heavy halves and the events feed under
 * them, ranked from `radar`, the listener on the page's viewer socket. A
 * row selects its code and `selected`'s row is marked; an event opens its
 * code at the event. Its settings are the Order Book Sonar's, apart from
 * the map's.
 */
export function OceanSonar({
  radar,
  watchlist,
  selected,
  onSelect,
  onEvent,
}: {
  radar: Radar
  watchlist: ReadonlyArray<StockCode>
  selected: StockCode
  onSelect: (code: StockCode) => void
  onEvent: (event: MarketEvent) => void
}) {
  const watched = useMemo(() => new Set(watchlist), [watchlist])
  const board = useSpecialBoard()
  const { settings, change } = useRadarSettings()
  const [hovering, setHovering] = useState(false)
  const { scan, marketNow, resortsIn } = useRanking({
    readings: radar.readings,
    figures: radar.figures,
    events: radar.events,
    settings,
    board,
    watchlist: watched,
    clockOffset: radar.clockOffset,
    hovering,
  })
  const { events, codes } = useScannerCodes(radar.events, scan, marketNow)
  return (
    <section
      aria-label="Order Book Sonar"
      data-feed={radar.status}
      className="flex max-h-[100svh] min-h-96 flex-1 flex-col gap-2 overflow-hidden"
    >
      <h2 className="text-[13px] font-semibold">Order Book Sonar</h2>
      <Toolbar
        settings={settings}
        onChange={change}
        note={hovering ? "order held" : `re-sorts in ${resortsIn}s`}
      />
      <p aria-label="Coverage" className="text-[12px] text-muted-foreground">
        {Effect.runSync(coverageNote(scan))}
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        <Halves
          scan={scan}
          onHover={setHovering}
          view={{
            readings: radar.readings,
            rankBy: settings.rankBy,
            marketNow,
            watchlist: watched,
            events,
            pick: { _tag: "Select", selected, onSelect },
          }}
        />
      </div>
      <EventFeed
        store={radar.events}
        codes={codes}
        onOpen={onEvent}
        className="max-h-64 shrink-0 min-[1100px]:static min-[1100px]:max-h-64"
      />
    </section>
  )
}
