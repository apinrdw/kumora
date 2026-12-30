import { createFileRoute } from "@tanstack/react-router"
import type { StockCode } from "@workspace/client"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useCallback } from "react"

import { KToaster } from "@/components/k/toast"
import { DayStrip, useRecordedDays } from "@/components/market-live/day-strip"
import { shownDay } from "@/components/market-live/selected-code-day"
import { MarketOceanDay } from "@/components/market-ocean/ocean-day"
import { useLastStock } from "@/components/use-last-stock"
import { useLoaderRefresh } from "@/components/use-loader-refresh"
import {
  parseMarketOceanSearch,
  type MarketOceanSearch,
} from "@/lib/market-ocean-search"
import { marketOceanFn } from "@/server/market-live/market-ocean.functions"

// Market Ocean (spec apinrdw/kumora#908): the market map, the Order Book
// Sonar and Market Live Waves' charts and book on one screen, every pane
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
  const search = Route.useSearch()
  const { code, day } = search
  const route = { search, navigate: Route.useNavigate() }
  const { closed, today, changesIn, clockOffset } = Route.useLoaderData()
  useLoaderRefresh(changesIn)
  useLastCode(code)
  // Held outside the day's mount, so the 17:00 switch to today's close keeps
  // the strip's reload after the seal.
  // Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
  // (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
  const days = useRecordedDays(today, closed?.day)
  const shown = Effect.runSync(shownDay(day, closed, today))
  return (
    <>
      {code !== undefined && (
        // Fresh stores and sockets for each mount: a day shown live, at
        // today's close or recorded. Nothing in it outlives the day mode.
        <MarketOceanDay
          key={shown.mount}
          route={route}
          selected={code}
          day={shown.shown}
          clock={{ today, clockOffset }}
          market={shown.market}
          days={<DayStrip shown={day} days={days} wide />}
          sealedDays={days}
          closed={shown.closed}
        />
      )}
      {/* Outside the day's mount, so an alert's toast stays on screen when
          the day changes. */}
      <KToaster />
    </>
  )
}
