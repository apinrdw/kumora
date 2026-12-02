import { createFileRoute, useRouter } from "@tanstack/react-router"
import type { SectorName, StockCode } from "@workspace/relay"
import { clientRuntime } from "@workspace/client"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { KButton } from "@/components/k/button"
import { KEmptyState } from "@/components/k/empty-state"
import {
  BubbleCanvas,
  type BubbleMapHandle,
} from "@/components/market-bubbles/bubble-canvas"
import { Filters } from "@/components/market-bubbles/filters"
import { MarketStripBar } from "@/components/market-bubbles/market-strip-bar"
import { snapshotMap } from "@/components/market-bubbles/snapshot"
import {
  useBubbleFrame,
  useCodeNames,
  type BubbleFrame,
} from "@/components/market-bubbles/use-bubble-frame"
import { useMarketFlow } from "@/components/market-bubbles/use-market-flow"
import { usePhone } from "@/components/market-bubbles/use-phone"
import { useSectors } from "@/components/market-bubbles/use-sectors"
import { useMarketPhase } from "@/components/market-live/market-conditions"
import { useStockCodeList } from "@/components/market-live/use-stock-code-list"
import { inSector } from "@/lib/bubble-sectors"
import type { BubbleFigures, BubbleView, MarketFlow } from "@/lib/bubbles"
import { tapeTime } from "@/lib/format"
import {
  DEFAULT_VIEW,
  parseMarketBubblesSearch,
  PHONE_VIEW,
  searchOfView,
  viewOfSearch,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"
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

// The map's bubbles each second, the view's sector cut from the ranked ones.
function useSectorFrame(
  flow: MarketFlow,
  view: BubbleView,
  clockOffset: number
) {
  const sectors = useSectors()
  const { sector } = view
  const cut = useCallback(
    (ranked: ReadonlyArray<BubbleFigures>) => inSector(ranked, sectors, sector),
    [sectors, sector]
  )
  const phase = useMarketPhase()
  const frame = useBubbleFrame(flow, view, cut, phase, clockOffset)
  return { frame, sectors, phase }
}

// The snapshot button's handler, and the ref of the box that holds the
// map's canvas. The caption's time is Market Live Waves' clock, `clockOffset` ms
// ahead of the browser's.
function useSnapshot(view: BubbleView, clockOffset: number) {
  const map = useRef<HTMLDivElement>(null)
  const snapshot = useCallback(() => {
    const canvas = map.current?.querySelector("canvas")
    if (canvas === null || canvas === undefined) return
    clientRuntime.runFork(
      snapshotMap(canvas, view, Date.now() + clockOffset).pipe(
        Effect.catchTag("SnapshotFailed", (error) =>
          Effect.logWarning("Snapshot not saved", error)
        )
      )
    )
  }, [view, clockOffset])
  return { map, snapshot }
}

// The view the URL names, over the device's defaults (Top 50 on a phone),
// and its change, which keeps those defaults out of the URL.
function useBubbleView() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const phone = usePhone()
  const defaults = phone ? PHONE_VIEW : DEFAULT_VIEW
  const view = useMemo(
    () => Effect.runSync(viewOfSearch(search, defaults)),
    [search, defaults]
  )
  const change = useCallback(
    (patch: MarketBubblesSearch) => {
      const next = Effect.runSync(searchOfView(patch, defaults))
      void navigate({
        search: (previous: MarketBubblesSearch) => ({ ...previous, ...next }),
        replace: true,
        resetScroll: false,
      })
    },
    [navigate, defaults]
  )
  // A `top` the URL names that is this device's default leaves the URL, once
  // the device is known (the comment at parseMarketBubblesSearch).
  const { top } = search
  useEffect(() => {
    if (phone !== undefined && top === defaults.top) change({ top })
  }, [phone, top, defaults, change])
  return { view, change }
}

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
  const { view, change } = useBubbleView()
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

// "Session closed, showing up to 15:49:58" while no session runs.
function SessionLabel({ frame }: { frame: BubbleFrame }) {
  if (frame._tag !== "Shown" || !frame.closed) return null
  return (
    <p role="status" className="text-warning text-xs">
      Session closed, showing up to {Effect.runSync(tapeTime(frame.end))}
    </p>
  )
}
