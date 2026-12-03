import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import type { StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { useCallback } from "react"

import { DayStrip } from "@/components/market-live/day-strip"
import { LayoutB } from "@/components/market-live/layout-b"
import {
  SelectedCodeBook,
  SelectedCodeChart,
  SelectedCodeReadout,
  SelectedCodeTape,
  useLoaderRefresh,
  useSelectedCodeDay,
} from "@/components/market-live/selected-code-day"
import { SpeakerToggle } from "@/components/market-live/speaker-toggle"
import { StockCodePalette } from "@/components/market-live/stock-code-palette"
import { BigOnlyToggle, SweepLog } from "@/components/market-live/sweep-log"
import { Watchlist } from "@/components/market-live/watchlist"
import {
  DEFAULT_CODE,
  parseMarketLiveSearch,
  type MarketLiveSearch,
  type Panel,
} from "@/lib/market-live-search"
import type { ClosedMarket } from "@/server/market-live/closed-market"
import { closedMarketFn } from "@/server/market-live/closed-market.functions"

export const Route = createFileRoute("/_app/market-live")({
  staticData: {
    feature: "market-live",
    crumbs: () => Effect.succeed([{ label: "Market Live Waves" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketLiveSearch(raw)),
  loader: () => runLoader(loadServerFn(() => closedMarketFn())),
  // Looked at again when it may change (below), not on each code picked.
  staleTime: 60_000,
  head: () => ({ meta: [{ title: "Market Live Waves · KUMORA Terminal" }] }),
  component: MarketLivePage,
})

function MarketLivePage() {
  const { day } = Route.useSearch()
  const { closed, today, changesIn } = Route.useLoaderData()
  useLoaderRefresh(changesIn)
  // The URL's recorded day; else, while the market is shut, the latest
  // trading day at its close; else the live page.
  const shown = day ?? closed?.day
  return (
    <div className="flex flex-col gap-4">
      <DayStrip shown={day} closedDay={closed?.day} />
      {/* Fresh stores and sockets for each day shown. */}
      <MarketLiveDay
        key={shown ?? "live"}
        day={shown}
        today={today}
        closed={day === undefined ? closed : undefined}
      />
    </div>
  )
}

// What the page keeps in its URL, so a shared link opens it: the selected
// code, the panel tab, the sweep log's Big only toggle, and the book
// event a link lands on. Picking a code adds a history entry and leaves the
// event; switching a view replaces it and keeps the scroll.
function useMarketLiveSearch() {
  const { code: selected = DEFAULT_CODE, panel, big, event } = Route.useSearch()
  const navigate = Route.useNavigate()
  const change = useCallback(
    (patch: MarketLiveSearch, view: boolean) =>
      void navigate({
        search: (previous: MarketLiveSearch) => ({ ...previous, ...patch }),
        replace: view,
        resetScroll: !view,
      }),
    [navigate]
  )
  const select = useCallback(
    (code: StockCode) => change({ code, event: undefined }, false),
    [change]
  )
  const pickPanel = useCallback(
    (next: Panel) => change({ panel: next }, true),
    [change]
  )
  const setBigOnly = useCallback(
    (on: boolean) => change({ big: on || undefined }, true),
    [change]
  )
  return {
    selected,
    select,
    event,
    panel,
    pickPanel,
    log: { on: big === true, onChange: setBigOnly },
  }
}

function MarketLiveDay({
  day,
  today,
  closed,
}: {
  day: WibDate | undefined
  // The market clock's date: the live page's day.
  today: WibDate
  closed: ClosedMarket["closed"]
}) {
  const { selected, select, event, ...search } = useMarketLiveSearch()
  const view = useSelectedCodeDay({ day, today, selected, select })
  const { flow, watchlist } = view
  return (
    <>
      <h1 className="text-2xl font-bold">Market Live Waves</h1>
      {view.newVersion.alert}
      <LayoutB
        code={selected}
        charts={
          <>
            <SelectedCodeChart view={view} closed={closed} />
            <SelectedCodeReadout view={view} event={event} />
          </>
        }
        log={
          flow && (
            <SweepLog
              store={flow.sweeps}
              cursor={view.cursor}
              withBrokers={view.withBrokers}
              bigOnly={search.log.on}
              controls={<BigOnlyToggle {...search.log} />}
            />
          )
        }
        allCodes={view.allCodes}
        withBrokers={view.withBrokers}
        panel={search.panel}
        onPanel={search.pickPanel}
        watchlist={
          <Watchlist
            codes={watchlist.codes}
            list={view.codes}
            store={view.stores.dayStates}
            onAdd={watchlist.add}
            onRemove={watchlist.remove}
            onSelect={select}
          />
        }
        book={<SelectedCodeBook view={view} />}
        tape={<SelectedCodeTape view={view} controls={<SpeakerToggle />} />}
      />
      <StockCodePalette list={view.codes} onPick={select} />
    </>
  )
}
