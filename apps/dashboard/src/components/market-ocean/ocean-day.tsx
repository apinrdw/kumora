import { useRouter } from "@tanstack/react-router"
import { clientRuntime, type StockCode } from "@workspace/client"
import { IHSG, type RecordedDay, type WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useEffect, useMemo, type ComponentProps } from "react"

import {
  useStripFigures,
  useStripStore,
  type StripStore,
} from "@/components/market-bubbles/strip-store"
import type { MarketClock } from "@/components/market-bubbles/use-market-flow"
import { useCodeNames } from "@/components/market-bubbles/use-bubble-frame"
import { useBubbleView } from "@/components/market-bubbles/use-bubble-view"
import {
  SelectedCodeBook,
  SelectedCodeChart,
  SelectedCodeReadout,
  type MarketDay,
  type SelectedCodeDay,
  useSearchChange,
  useSelectedCodeDay,
} from "@/components/market-live/selected-code-day"
import { StockCodePalette } from "@/components/market-live/stock-code-palette"
import { useSpecialBoard } from "@/components/market-live/use-special-board"
import { useWatchlistPins } from "@/components/market-live/use-watchlist"
import { SweepLog } from "@/components/market-live/sweep-log"
import { useMarketListeners } from "@/components/market-ocean/market-listeners"
import {
  OceanLayout,
  type BarTabs,
} from "@/components/market-ocean/ocean-layout"
import { OceanFigures } from "@/components/market-ocean/ocean-figures"
import { OceanBreadth } from "@/components/market-ocean/ocean-breadth"
import { OceanMap } from "@/components/market-ocean/ocean-map"
import {
  LiveDayOnly,
  OceanStrip,
  PaneFreshness,
} from "@/components/market-ocean/ocean-panes"
import { OceanSonar, SonarFeed } from "@/components/market-ocean/ocean-sonar"
import { WatchlistBooks } from "@/components/market-ocean/watchlist-books"
import type { HomeSlot } from "@/components/use-rehomed"
import { eventKey } from "@/lib/book-events"
import { rememberStock } from "@/lib/last-stock"
import type { MarketOceanSearch } from "@/lib/market-ocean-search"
import type { Breadth } from "@/lib/market-strip"
import type { BreadthGroup } from "@/lib/breadth-group"
import type { MarketEvent } from "@/lib/order-flow-events"
import type { ClosedMarket } from "@/server/market-live/closed-market"

// Market Ocean's day (spec apinrdw/kumora#908): the page's stores and its
// one viewer socket for one day mode, and the panes over them.
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)

// The page's URL: its search params and the navigate that changes them.
export interface OceanRoute {
  readonly search: MarketOceanSearch
  readonly navigate: (options: {
    search: (previous: MarketOceanSearch) => MarketOceanSearch
    replace: boolean
    resetScroll: boolean
  }) => Promise<void>
}

// Picking a code adds a history entry, leaves the event and is remembered
// for the next visit; switching a pane replaces the entry and keeps the
// scroll.
function useMarketOceanSearch(
  { search, navigate }: OceanRoute,
  selected: StockCode
) {
  const { event, market, pane, column } = search
  const { change, select } = useSearchChange<MarketOceanSearch>(navigate)
  const pickTab = useCallback(
    (picked: BarTabs, leaves: boolean) =>
      change({ ...picked, ...(leaves && { event: undefined }) }, true),
    [change]
  )
  // An event picks its code, and the readout's list lands on it.
  const selectAt = useCallback(
    (picked: MarketEvent) =>
      change(
        { code: picked.code, event: Effect.runSync(eventKey(picked)) },
        false
      ),
    [change]
  )
  useEffect(() => {
    clientRuntime.runFork(rememberStock(selected))
  }, [selected])
  return {
    select,
    selectAt,
    tabs: { market, pane, column },
    pickTab,
    event,
  }
}

// Market Ocean on a code: its address, for a bubble's link.
function useOceanHref() {
  const router = useRouter()
  return useCallback(
    (code: StockCode) =>
      router.buildLocation({ to: "/market-ocean", search: { code } }).href,
    [router]
  )
}

/**
 * The market panes on `market`'s day: the strip's market figures, the map,
 * the Sonar and Breadth, the strip and Breadth on one read each second
 * (useStripStore), over the page's one viewer socket and its listeners
 * (market-listeners.ts). On the live day the socket feeds the page
 * (`view.apply`).
 */
function useMarketPanes(
  route: OceanRoute,
  view: SelectedCodeDay,
  market: MarketDay,
  clock: MarketClock,
  onEvent: (event: MarketEvent) => void
) {
  const { readings, watchedBooks } = view.stores
  const watchlistStores = useMemo(
    () => [readings, watchedBooks],
    [readings, watchedBooks]
  )
  const listeners = useMarketListeners({
    market,
    clock,
    selected: view.selected,
    watched: view.watched,
    watchlistStores,
    page: { apply: view.apply, outdated: view.newVersion.outdated },
  })
  const { view: mapView, change: changeMap } = useBubbleView(
    route.search,
    route.navigate
  )
  const names = useCodeNames(view.codes)
  const hrefOf = useOceanHref()
  const { bubbles } = listeners
  const { clockOffset } = clock
  const strip = useStripStore(market === "past" ? undefined : bubbles.flow)
  // Asked for here, not in the Sonar, which rests until its tab first shows:
  // its first ranking then leaves out the board's codes already.
  const board = useSpecialBoard()
  // Switching the Breadth group, a view as a bar's tab is, replaces the
  // entry; Up, the default, leaves the URL.
  const pickGroup = (group: BreadthGroup) =>
    void route.navigate({
      search: (previous) => ({
        ...previous,
        breadth: group === "up" ? undefined : group,
      }),
      replace: true,
      resetScroll: false,
    })
  if (market === "past")
    return {
      figures: undefined,
      map: <LiveDayOnly label="Market map" />,
      breadth: <LiveDayOnly label="Breadth" />,
      sonar: () => <LiveDayOnly label="Sonar" />,
      feed: undefined,
      events: <LiveDayOnly label="Events" />,
    }
  const sonarFreshness = (
    <PaneFreshness market={market} status={listeners.radar.status} />
  )
  const mapFreshness = <PaneFreshness market={market} status={bubbles.status} />
  return {
    figures: (
      <StripFigures
        strip={strip}
        selected={view.selected}
        onSelect={view.select}
      />
    ),
    breadth: (
      <StripBreadth
        strip={strip}
        selected={view.selected}
        onSelect={view.select}
        group={route.search.breadth ?? "up"}
        onGroup={pickGroup}
        freshness={mapFreshness}
      />
    ),
    map: (
      <OceanMap
        flow={bubbles.flow}
        status={bubbles.status}
        clockOffset={clockOffset}
        view={mapView}
        onView={changeMap}
        names={names}
        selected={view.selected}
        hrefOf={hrefOf}
        onSelect={view.select}
        freshness={mapFreshness}
      />
    ),
    sonar: (feed: HomeSlot) => (
      <OceanSonar
        radar={listeners.radar}
        board={board}
        watchlist={view.watchlist.codes}
        selected={view.selected}
        onSelect={view.select}
        onEvent={onEvent}
        freshness={sonarFreshness}
        feed={feed}
      />
    ),
    // The Events tab shows the Sonar's pill.
    events: <div className="flex">{sonarFreshness}</div>,
    feed: (
      <SonarFeed radar={listeners.radar} codes={NO_CODES} onEvent={onEvent} />
    ),
  }
}

// Breadth before the strip's first read.
const NO_BREADTH: Breadth = { up: [], down: [], unchanged: [] }

// The header's figures and the Breadth pane redraw with each second's read,
// and nothing around them does.
function StripFigures({
  strip,
  ...props
}: { strip: StripStore } & Omit<
  ComponentProps<typeof OceanFigures>,
  "figures"
>) {
  const figures = useStripFigures(strip)
  return figures && <OceanFigures figures={figures} {...props} />
}
function StripBreadth({
  strip,
  ...props
}: { strip: StripStore } & Omit<
  ComponentProps<typeof OceanBreadth>,
  "breadth"
>) {
  const breadth = useStripFigures(strip)?.breadth ?? NO_BREADTH
  return <OceanBreadth breadth={breadth} {...props} />
}

// The Sonar's feed before the page hydrates lists no code's events.
const NO_CODES: ReadonlySet<StockCode> = new Set()

// The panes over the selected code's aggressor sides: none for an index,
// whose sweep area says why; a recorded day's All codes says it shows today
// only.
function flowPanes(view: SelectedCodeDay) {
  const { flow } = view
  if (flow === undefined) return { sweeps: undefined, allCodes: undefined }
  return {
    sweeps: (
      <SweepLog
        store={flow.sweeps}
        cursor={view.cursor}
        withBrokers={view.withBrokers}
      />
    ),
    allCodes:
      view.day === undefined ? (
        view.allCodes
      ) : (
        <LiveDayOnly label="All codes" />
      ),
  }
}

// IHSG is watched beside the watchlist, so the strip has its Day state.
const ALSO_WATCH: ReadonlyArray<StockCode> = [IHSG]

/**
 * Market Ocean on one day mode (`shownDay`'s `mount`): every store and
 * socket that day mode fills, and the panes over them. The page keys it by
 * the mount.
 */
export function MarketOceanDay({
  route,
  selected,
  day,
  clock,
  market,
  days,
  sealedDays,
  closed,
}: {
  route: OceanRoute
  selected: StockCode
  day: WibDate | undefined
  clock: MarketClock
  // The day the map shows, or none on a past day.
  market: MarketDay
  // The day strip, and the days it shows, held by the page across mounts.
  days: React.ReactNode
  sealedDays: ReadonlyArray<RecordedDay>
  closed: ClosedMarket["closed"]
}) {
  const { select, selectAt, tabs, pickTab, event } = useMarketOceanSearch(
    route,
    selected
  )
  const view = useSelectedCodeDay({
    day,
    today: clock.today,
    selected,
    select,
    alsoWatch: ALSO_WATCH,
    page: "Market Ocean",
  })
  const { watchlist } = view
  const pins = useWatchlistPins(watchlist.codes)
  const marketPanes = useMarketPanes(route, view, market, clock, selectAt)
  return (
    <>
      <OceanLayout
        panes={{
          strip: (
            <OceanStrip
              dayStates={view.stores.dayStates}
              figures={marketPanes.figures}
              days={days}
              sealedDays={sealedDays}
              date={day ?? clock.today}
              alert={view.newVersion.alert}
            />
          ),
          watchlistBooks: (
            <WatchlistBooks
              codes={watchlist.codes}
              pinned={pins.pinned}
              onTogglePin={pins.toggle}
              list={view.codes}
              recorded={day !== undefined}
              dayStates={view.stores.dayStates}
              bookFigures={view.stores.bookFigures}
              readings={view.stores.readings}
              books={view.stores.watchedBooks}
              onAdd={watchlist.add}
              onRemove={watchlist.remove}
              onSelect={select}
            />
          ),
          book: <SelectedCodeBook view={view} />,
          readout: <SelectedCodeReadout view={view} event={event} />,
          ...flowPanes(view),
          watchlistSweeps: view.watchlistSweeps,
          charts: <SelectedCodeChart view={view} closed={closed} />,
          map: marketPanes.map,
          sonar: marketPanes.sonar,
          events: marketPanes.events,
          breadth: marketPanes.breadth,
          feed: marketPanes.feed,
        }}
        tabs={tabs}
        event={event !== undefined}
        onPick={pickTab}
      />
      <StockCodePalette list={view.codes} onPick={select} />
    </>
  )
}
