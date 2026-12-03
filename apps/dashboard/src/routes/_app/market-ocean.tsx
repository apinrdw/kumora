import { createFileRoute } from "@tanstack/react-router"
import { clientRuntime, type StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect, Fiber } from "effect"
import { useCallback, useEffect } from "react"

import { DayStrip } from "@/components/market-live/day-strip"
import {
  SelectedCodeBook,
  SelectedCodeChart,
  SelectedCodeReadout,
  SelectedCodeTape,
  useLoaderRefresh,
  shownDay,
  useSearchChange,
  useSelectedCodeDay,
} from "@/components/market-live/selected-code-day"
import { StockCodePalette } from "@/components/market-live/stock-code-palette"
import { SweepLog } from "@/components/market-live/sweep-log"
import { Watchlist } from "@/components/market-live/watchlist"
import { OceanLayout } from "@/components/market-ocean/ocean-layout"
import {
  FlowTabs,
  IHSG,
  LiveDayOnly,
  OceanStrip,
  PanePlaceholder,
} from "@/components/market-ocean/ocean-panes"
import {
  OceanSonar,
  useOceanRadar,
} from "@/components/market-ocean/ocean-sonar"
import { eventKey } from "@/lib/book-events"
import { lastStock, rememberStock } from "@/lib/last-stock"
import type { MarketEvent } from "@/lib/order-flow-events"
import {
  parseMarketOceanSearch,
  type MarketOceanSearch,
  type Pane,
} from "@/lib/market-ocean-search"
import type { ClosedMarket } from "@/server/market-live/closed-market"
import { closedMarketFn } from "@/server/market-live/closed-market.functions"

// Market Ocean (spec apinrdw/kumora#908): the market map, the Order Book
// Sonar and Market Live Waves' charts and tape on one screen, every pane
// showing the one selected code, on Live Waves' one viewer socket.
export const Route = createFileRoute("/_app/market-ocean")({
  staticData: {
    feature: "market-live",
    crumbs: () => Effect.succeed([{ label: "Market Ocean" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketOceanSearch(raw)),
  // Live Waves' loader: the closed market, looked at again when it may change.
  loader: () => runLoader(loadServerFn(() => closedMarketFn())),
  staleTime: 60_000,
  head: () => ({ meta: [{ title: "Market Ocean · KUMORA Terminal" }] }),
  component: MarketOceanPage,
})

// No code in the URL: the code this browser viewed last, else BBCA, put in
// it. Browser storage exists only in the browser, so the page waits for it
// there.
function useLastCode(code: StockCode | undefined) {
  const navigate = Route.useNavigate()
  useEffect(() => {
    if (code !== undefined) return
    const fiber = clientRuntime.runFork(
      Effect.flatMap(lastStock, (last) =>
        Effect.sync(
          () =>
            void navigate({
              search: (previous: MarketOceanSearch) => ({
                ...previous,
                code: last,
              }),
              replace: true,
            })
        )
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [code, navigate])
}

function MarketOceanPage() {
  const { code, day } = Route.useSearch()
  const { closed, today, changesIn } = Route.useLoaderData()
  useLoaderRefresh(changesIn)
  useLastCode(code)
  const shown = shownDay(day, closed)
  return (
    code !== undefined && (
      // Fresh stores and sockets for each day shown.
      <MarketOceanDay
        key={shown.shown ?? "live"}
        selected={code}
        day={shown.shown}
        today={today}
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
  return { select, selectAt, pane, pickPane, event }
}

// IHSG is watched beside the watchlist, so the strip has its Day state.
const ALSO_WATCH: ReadonlyArray<StockCode> = [IHSG]

function MarketOceanDay({
  selected,
  day,
  today,
  days,
  closed,
}: {
  selected: StockCode
  day: WibDate | undefined
  // The market clock's date: the live page's day.
  today: WibDate
  days: React.ReactNode
  closed: ClosedMarket["closed"]
}) {
  const { select, selectAt, pane, pickPane, event } =
    useMarketOceanSearch(selected)
  const view = useSelectedCodeDay({
    day,
    today,
    selected,
    select,
    alsoWatch: ALSO_WATCH,
    page: "Market Ocean",
  })
  const { flow, watchlist } = view
  // The tape's socket feeds the Sonar too.
  const sonar = useOceanRadar(view.apply)
  return (
    <>
      <OceanLayout
        panes={{
          strip: (
            <OceanStrip
              dayStates={view.stores.dayStates}
              days={days}
              alert={view.newVersion.alert}
            />
          ),
          wbooks: (
            <Watchlist
              codes={watchlist.codes}
              list={view.codes}
              store={view.stores.dayStates}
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
          flow: (
            <FlowTabs
              pane={pane}
              onPane={pickPane}
              allCodes={
                day === undefined ? (
                  view.allCodes
                ) : (
                  <LiveDayOnly label="All codes" />
                )
              }
              tape={<SelectedCodeTape view={{ ...view, apply: sonar.hear }} />}
            />
          ),
          map: <PanePlaceholder label="Market map" />,
          // Today's close opens no socket yet: live only, as a recorded day.
          sonar:
            day === undefined ? (
              <OceanSonar
                radar={sonar.radar}
                watchlist={watchlist.codes}
                selected={selected}
                onSelect={select}
                onEvent={selectAt}
              />
            ) : (
              <LiveDayOnly label="Order Book Sonar" />
            ),
        }}
      />
      <StockCodePalette list={view.codes} onPick={select} />
    </>
  )
}
