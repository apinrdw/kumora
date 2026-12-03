import { createFileRoute, useRouter } from "@tanstack/react-router"
import { clientRuntime, type StockCode } from "@workspace/client"
import { IHSG, type WibDate } from "@workspace/relay"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useCallback, useEffect, useMemo } from "react"

import { MarketFlowFigures } from "@/components/market-bubbles/market-strip-bar"
import type { MarketClock } from "@/components/market-bubbles/use-market-flow"
import { useCodeNames } from "@/components/market-bubbles/use-bubble-frame"
import { useBubbleView } from "@/components/market-bubbles/use-bubble-view"

import { DayStrip, useSealedDays } from "@/components/market-live/day-strip"
import {
  SelectedCodeBook,
  SelectedCodeChart,
  SelectedCodeReadout,
  SelectedCodeTape,
  useLoaderRefresh,
  shownDay,
  type MarketDay,
  type SelectedCodeDay,
  useSearchChange,
  useSelectedCodeDay,
} from "@/components/market-live/selected-code-day"
import { StockCodePalette } from "@/components/market-live/stock-code-palette"
import { SweepLog } from "@/components/market-live/sweep-log"
import { useMarketListeners } from "@/components/market-ocean/market-listeners"
import {
  bookBehindTab,
  OceanLayout,
} from "@/components/market-ocean/ocean-layout"
import { OceanMap } from "@/components/market-ocean/ocean-map"
import {
  LiveDayOnly,
  OceanStrip,
  PaneFreshness,
} from "@/components/market-ocean/ocean-panes"
import { OceanSonar } from "@/components/market-ocean/ocean-sonar"
import { WatchlistBooks } from "@/components/market-ocean/watchlist-books"
import { useLastStock } from "@/components/use-last-stock"
import { eventKey } from "@/lib/book-events"
import { rememberStock } from "@/lib/last-stock"
import type { MarketEvent } from "@/lib/order-flow-events"
import {
  parseMarketOceanSearch,
  type MarketOceanSearch,
  type Pane,
} from "@/lib/market-ocean-search"
import type { ClosedMarket } from "@/server/market-live/closed-market"
import { marketOceanFn } from "@/server/market-live/market-ocean.functions"

// Market Ocean (spec apinrdw/kumora#908): the market map, the Order Book
// Sonar and Market Live Waves' charts and tape on one screen, every pane
// showing the one selected code, on Live Waves' one viewer socket.
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
export const Route = createFileRoute("/_app/market-ocean")({
  staticData: {
    feature: "market-live",
    crumbs: () => Effect.succeed([{ label: "Market Ocean" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketOceanSearch(raw)),
  // Live Waves' loader: the closed market, looked at again when it may
  // change; with Market Ocean Bubbles' market clock offset, for the map.
  loader: () => runLoader(loadServerFn(() => marketOceanFn())),
  staleTime: 60_000,
  head: () => ({ meta: [{ title: "Market Ocean · KUMORA Terminal" }] }),
  component: MarketOceanPage,
})

// No code in the URL: the code this browser viewed last, else BBCA, put in
// it.
function useLastCode(code: StockCode | undefined) {
  const navigate = Route.useNavigate()
  useLastStock(
    code === undefined,
    useCallback(
      (last: StockCode) =>
        void navigate({
          search: (previous: MarketOceanSearch) => ({
            ...previous,
            code: last,
          }),
          replace: true,
        }),
      [navigate]
    )
  )
}

function MarketOceanPage() {
  const { code, day } = Route.useSearch()
  const { closed, today, changesIn, clockOffset } = Route.useLoaderData()
  useLoaderRefresh(changesIn)
  useLastCode(code)
  const shown = Effect.runSync(shownDay(day, closed, today))
  return (
    code !== undefined && (
      // Fresh stores and sockets for each mount: a day shown live, at
      // today's close or recorded.
      <MarketOceanDay
        key={shown.mount}
        selected={code}
        day={shown.shown}
        clock={{ today, clockOffset }}
        market={shown.market}
        days={<DayStrip shown={day} closedDay={closed?.day} />}
        closed={shown.closed}
      />
    )
  )
}

// Picking a code adds a history entry, leaves the event and is remembered
// for the next visit; switching a pane replaces the entry and keeps the
// scroll.
function useMarketOceanSearch(selected: StockCode) {
  const { pane, event } = Route.useSearch()
  const { change, select } = useSearchChange<MarketOceanSearch>(
    Route.useNavigate()
  )
  const pickPane = useCallback(
    (next: Pane) => change({ pane: next }, true),
    [change]
  )
  // An event picks its code, and the readout's list lands on it; where the
  // readout is behind a tab, that tab opens, or it would land unseen.
  const selectAt = useCallback(
    (picked: MarketEvent) =>
      change(
        {
          code: picked.code,
          event: Effect.runSync(eventKey(picked)),
          ...(Effect.runSync(bookBehindTab) && { pane: "book" as const }),
        },
        false
      ),
    [change]
  )
  useEffect(() => {
    clientRuntime.runFork(rememberStock(selected))
  }, [selected])
  return { select, selectAt, pane, pickPane, event }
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
 * The market panes on `market`'s day: the strip's market figures, the map
 * and the Order Book Sonar, over listeners (market-listeners.ts). `tapeView` is `view`
 * with its viewer messages and a newer protocol handed to those listeners too,
 * for the live tape, whose socket is the page's one on the live day.
 */
function useMarketPanes(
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
    watched: view.watched,
    watchlistStores,
    page: { apply: view.apply, outdated: view.newVersion.outdated },
  })
  const { view: mapView, change: changeMap } = useBubbleView(
    Route.useSearch(),
    Route.useNavigate()
  )
  const names = useCodeNames(view.codes)
  const hrefOf = useOceanHref()
  const { bubbles } = listeners
  const { clockOffset } = clock
  const tapeView = {
    ...view,
    apply: listeners.tape.apply,
    newVersion: { ...view.newVersion, outdated: listeners.tape.outdated },
  }
  if (market === "past")
    return {
      tapeView,
      figures: undefined,
      map: <LiveDayOnly label="Market map" />,
      sonar: <LiveDayOnly label="Order Book Sonar" />,
    }
  return {
    tapeView,
    figures: (
      <MarketFlowFigures flow={bubbles.flow} clockOffset={clockOffset} />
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
        freshness={<PaneFreshness market={market} status={bubbles.status} />}
      />
    ),
    sonar: (
      <OceanSonar
        radar={listeners.radar}
        watchlist={view.watchlist.codes}
        selected={view.selected}
        onSelect={view.select}
        onEvent={onEvent}
        freshness={
          <PaneFreshness market={market} status={listeners.radar.status} />
        }
      />
    ),
  }
}

// IHSG is watched beside the watchlist, so the strip has its Day state.
const ALSO_WATCH: ReadonlyArray<StockCode> = [IHSG]

function MarketOceanDay({
  selected,
  day,
  clock,
  market,
  days,
  closed,
}: {
  selected: StockCode
  day: WibDate | undefined
  clock: MarketClock
  // The day the map shows, or none on a past day.
  market: MarketDay
  days: React.ReactNode
  closed: ClosedMarket["closed"]
}) {
  const { select, selectAt, pane, pickPane, event } =
    useMarketOceanSearch(selected)
  const view = useSelectedCodeDay({
    day,
    today: clock.today,
    selected,
    select,
    alsoWatch: ALSO_WATCH,
    page: "Market Ocean",
  })
  const { flow, watchlist } = view
  const marketPanes = useMarketPanes(view, market, clock, selectAt)
  const sealedDays = useSealedDays(clock.today)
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
              list={view.codes}
              dayStates={view.stores.dayStates}
              readings={view.stores.readings}
              books={view.stores.watchedBooks}
              onAdd={watchlist.add}
              onRemove={watchlist.remove}
              onSelect={select}
            />
          ),
          book: (
            <>
              <SelectedCodeBook view={view} />
              <SelectedCodeReadout view={view} event={event} />
            </>
          ),
          sweeps: flow && (
            <SweepLog
              store={flow.sweeps}
              cursor={view.cursor}
              withBrokers={view.withBrokers}
            />
          ),
          charts: <SelectedCodeChart view={view} closed={closed} />,
          // None for an index; a recorded day's says it shows today only.
          allCodes:
            flow === undefined ? undefined : day === undefined ? (
              view.allCodes
            ) : (
              <LiveDayOnly label="All codes" />
            ),
          tape: <SelectedCodeTape view={marketPanes.tapeView} />,
          map: marketPanes.map,
          sonar: marketPanes.sonar,
        }}
        pane={pane}
        onPane={pickPane}
      />
      <StockCodePalette list={view.codes} onPick={select} />
    </>
  )
}
