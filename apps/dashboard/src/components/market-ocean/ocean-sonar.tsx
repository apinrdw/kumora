import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { useMemo, useState, type ReactNode } from "react"

import { EventFeed } from "@/components/order-book-radar/event-feed"
import { Halves } from "@/components/order-book-radar/scanner"
import { Toolbar } from "@/components/order-book-radar/toolbar"
import type { useRadarListener } from "@/components/order-book-radar/use-radar-feed"
import { useRadarSettings } from "@/components/order-book-radar/use-radar-settings"
import {
  useRanking,
  useScannerCodes,
} from "@/components/order-book-radar/use-ranking"
import type { HomeSlot } from "@/components/use-rehomed"
import type { MarketEvent } from "@/lib/order-flow-events"
import { coverageNote } from "@/lib/order-book-radar"

type Radar = ReturnType<typeof useRadarListener>

/**
 * Market Ocean's Sonar (apinrdw/kumora#913): its `freshness`
 * pill, the scanner's toolbar, the Bid-heavy and Offer-heavy halves and the
 * events feed, ranked from `radar`, the listener on the page's viewer
 * socket. The feed goes into `feed`, under the halves or in a tab of its
 * own by width, and lists the scanner's codes wherever it shows. A row
 * selects its code and `selected`'s row is marked; an event opens its code
 * at the event. Its settings are its own, apart from the map's. `board` is the
 * Special Monitoring Board's codes, which it never ranks. It rests while no tab
 * shows any of it, and ranks again as one does (`useRanking`).
 */
export function OceanSonar({
  radar,
  board,
  watchlist,
  selected,
  onSelect,
  onEvent,
  freshness,
  feed,
}: {
  radar: Radar
  board: ReadonlySet<StockCode>
  watchlist: ReadonlyArray<StockCode>
  selected: StockCode
  onSelect: (code: StockCode) => void
  onEvent: (event: MarketEvent) => void
  freshness: ReactNode
  feed: HomeSlot
}) {
  const watched = useMemo(() => new Set(watchlist), [watchlist])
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
      aria-label="Sonar"
      data-feed={radar.status}
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
    >
      <div className="flex">{freshness}</div>
      <Toolbar
        settings={settings}
        onChange={change}
        note={hovering ? "order held" : `re-sorts in ${resortsIn}s`}
      />
      <p aria-label="Coverage" className="text-[12px] text-muted-foreground">
        {Effect.runSync(coverageNote(scan))}
      </p>
      {/* The halves and the events, where they show under them, split the
          height evenly, so the feed reads more than a handful of entries. */}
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
            pick: { selected, onSelect },
          }}
        />
      </div>
      {feed.here}
      {feed.into(<SonarFeed radar={radar} codes={codes} onEvent={onEvent} />)}
    </section>
  )
}

/**
 * The Sonar's events feed: `codes`' events, each opening its code at the
 * event. Before the page hydrates the layout shows one with no codes in
 * the feed's place, which the Sonar's own then takes.
 */
export function SonarFeed({
  radar,
  codes,
  onEvent,
}: {
  radar: Radar
  codes: ReadonlySet<StockCode>
  onEvent: (event: MarketEvent) => void
}) {
  return (
    <EventFeed
      store={radar.events}
      codes={codes}
      onOpen={onEvent}
      className="max-h-none min-h-40 flex-1 basis-0 min-[1100px]:static min-[1100px]:max-h-none"
    />
  )
}
