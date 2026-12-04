import { createFileRoute, useRouter } from "@tanstack/react-router"
import type { SectorName, StockCode } from "@workspace/relay"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useCallback, useEffect, useRef, useState } from "react"

import { KButton } from "@/components/k/button"
import { KEmptyState } from "@/components/k/empty-state"
import {
  BubbleCanvas,
  type BubbleMapHandle,
} from "@/components/market-bubbles/bubble-canvas"
import { Filters } from "@/components/market-bubbles/filters"
import { MarketStripBar } from "@/components/market-bubbles/market-strip-bar"
import { useCodeNames } from "@/components/market-bubbles/use-bubble-frame"
import {
  SessionLabel,
  useBubbleView,
  useSectorFrame,
  useSnapshot,
} from "@/components/market-bubbles/use-bubble-view"
import { useMarketFlow } from "@/components/market-bubbles/use-market-flow"
import { useStockCodeList } from "@/components/market-live/use-stock-code-list"
import { parseMarketBubblesSearch } from "@/lib/market-bubbles-search"
import { marketBubblesFn } from "@/server/market-live/market-bubbles.functions"

export const Route = createFileRoute("/_app/market-bubbles")({
  staticData: {
    feature: "market-live",
    crumbs: () => Effect.succeed([{ label: "Market Ocean Bubbles" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketBubblesSearch(raw)),
  loader: () => runLoader(loadServerFn(() => marketBubblesFn())),
  head: () => ({ meta: [{ title: "Market Ocean Bubbles · KUMORA Terminal" }] }),
  component: MarketBubblesPage,
})

// The loader's live day, asked again once its date turns, as Market Live Waves'
// is, so the flow, its backfill and the code list move to the new day
// together.
function useLiveDay() {
  const day = Route.useLoaderData()
  const router = useRouter()
  const { dayEndsIn } = day
  useEffect(() => {
    const timer = setTimeout(() => void router.invalidate(), dayEndsIn + 1000)
    return () => clearTimeout(timer)
  }, [router, dayEndsIn])
  return day
}

// Market Live Waves on a code: its address, and going there.
function useLiveLink() {
  const router = useRouter()
  const hrefOf = useCallback(
    (code: StockCode) =>
      router.buildLocation({ to: "/market-live", search: { code } }).href,
    [router]
  )
  const openLive = useCallback(
    (code: StockCode) =>
      void router.navigate({ to: "/market-live", search: { code } }),
    [router]
  )
  return { hrefOf, openLive }
}

function MarketBubblesPage() {
  const { today, clockOffset } = useLiveDay()
  const { view, change } = useBubbleView(Route.useSearch(), Route.useNavigate())
  const { hrefOf, openLive } = useLiveLink()
  const { flow, status, ihsg } = useMarketFlow(today, clockOffset)
  const { frame, sectors, phase } = useSectorFrame(flow, view, clockOffset)
  const showSector = useCallback(
    (sector: SectorName) => change({ sector }),
    [change]
  )
  const [find, setFind] = useState("")
  const bubbleMap = useRef<BubbleMapHandle>(null)
  const { map, snapshot } = useSnapshot(view, clockOffset)
  const names = useCodeNames(useStockCodeList(undefined, today))
  return (
    <div data-flow={status} className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Market Ocean Bubbles</h1>
          <p className="text-xs text-muted-foreground">
            Every stock code as a bubble: size and colour from the metrics you
            pick, over the window you pick.
          </p>
        </div>
        <SessionLabel frame={frame} />
      </header>
      <MarketStripBar
        flow={flow}
        ihsg={ihsg}
        today={today}
        phase={phase}
        clockOffset={clockOffset}
      />
      {status === "new-version" && (
        <div role="alert" className="flex items-center gap-3 text-[13px]">
          <span>
            A new version of Market Ocean Bubbles is out. Reload to continue.
          </span>
          <KButton size="sm" onClick={() => window.location.reload()}>
            Reload
          </KButton>
        </div>
      )}
      <Filters
        view={view}
        onChange={change}
        frame={frame}
        find={find}
        onFind={setFind}
        findMatch={() => bubbleMap.current?.match()}
        onSnapshot={snapshot}
      />
      {frame._tag === "Empty" ? (
        <KEmptyState
          kind="no-data"
          title="Bubbles start with the first trade at 09:00"
          description="Each stock code joins the map with its first regular-board trade of the day."
          className="mx-auto"
        />
      ) : (
        // The snapshot reads the map's canvas from here.
        <div ref={map}>
          <BubbleCanvas
            ref={bubbleMap}
            bubbles={frame._tag === "Shown" ? frame.bubbles : []}
            view={view}
            names={names}
            sectors={sectors}
            search={find}
            hrefOf={hrefOf}
            onPick={openLive}
            onPickSector={showSector}
            className="h-[calc(100dvh-15rem)] min-h-[420px] border-t border-border"
          />
        </div>
      )}
    </div>
  )
}
