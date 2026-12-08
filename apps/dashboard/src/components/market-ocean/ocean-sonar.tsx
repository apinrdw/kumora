import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { useMemo, useState, type ReactNode } from "react"

import { useSpecialBoard } from "@/components/market-live/use-special-board"
import { EventFeed } from "@/components/order-book-radar/event-feed"
import { Halves } from "@/components/order-book-radar/scanner"
import { Toolbar } from "@/components/order-book-radar/toolbar"
import type { useRadarListener } from "@/components/order-book-radar/use-radar-feed"
import { useRadarSettings } from "@/components/order-book-radar/use-radar-settings"
import {
  useRanking,
  useScannerCodes,
} from "@/components/order-book-radar/use-ranking"
import type { MarketEvent } from "@/lib/order-flow-events"
import { coverageNote } from "@/lib/order-book-radar"

type Radar = ReturnType<typeof useRadarListener>

/**
 * Market Ocean's Order Book Sonar (apinrdw/kumora#913): the scanner's
 * toolbar, the Bid-heavy and Offer-heavy halves and the events feed under
 * them, ranked from `radar`, the listener on the page's viewer socket. A
 * row selects its code and `selected`'s row is marked; an event opens its
 * code at the event. Its settings are the Order Book Sonar's, apart from
 * the map's. `freshness` is its pill, in its heading.
 */
export function OceanSonar({
  radar,
  watchlist,
  selected,
  onSelect,
  onEvent,
  freshness,
}: {
  radar: Radar
  watchlist: ReadonlyArray<StockCode>
  selected: StockCode
  onSelect: (code: StockCode) => void
  onEvent: (event: MarketEvent) => void
  freshness: ReactNode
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
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
    >
      <h2 className="flex items-center gap-2 text-[13px] font-semibold">
        Order Book Sonar
        {freshness}
      </h2>
      <Toolbar
        settings={settings}
        onChange={change}
        note={hovering ? "order held" : `re-sorts in ${resortsIn}s`}
      />
      <p aria-label="Coverage" className="text-[12px] text-muted-foreground">
        {Effect.runSync(coverageNote(scan))}
      </p>
      {/* The halves and the events split the height evenly, so the events
          feed reads more than a handful of entries. */}
      <div className="min-h-40 flex-1 basis-0 overflow-auto">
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
        className="max-h-none min-h-40 flex-1 basis-0 min-[1100px]:static min-[1100px]:max-h-none"
      />
    </section>
  )
}
