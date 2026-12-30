import { clientRuntime } from "@workspace/client"
import { Effect } from "effect"
import { useCallback, useEffect, useMemo, useRef } from "react"

import { useMarketPhase } from "@/components/market-live/market-conditions"
import { inSector } from "@/lib/bubble-sectors"
import type { BubbleFigures, MarketFlow } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"
import { tapeTime } from "@/lib/format"
import {
  DEFAULT_VIEW,
  PHONE_VIEW,
  searchOfView,
  viewOfSearch,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"

import { snapshotMap } from "./snapshot"
import { useBubbleFrame, type BubbleFrame } from "./use-bubble-frame"
import { usePhone } from "./use-phone"
import { useSectors } from "./use-sectors"

// The market map as Market Ocean Bubbles and Market Ocean both show it: its
// view from a page's URL, its bubbles each second and its snapshot.

// The map's bubbles each second, the view's sector cut from the ranked ones.
export function useSectorFrame(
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
export function useSnapshot(view: BubbleView, clockOffset: number) {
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

/**
 * The view a page's `search` names, over the device's defaults (Top 50 on a
 * phone), and its change through the page's `navigate`, which keeps those
 * defaults out of the URL and the page's other params in it.
 */
export function useBubbleView<S extends MarketBubblesSearch>(
  search: S,
  navigate: (options: {
    search: (previous: S) => S
    replace: boolean
    resetScroll: boolean
  }) => Promise<void>
) {
  const phone = usePhone()
  const defaults = phone ? PHONE_VIEW : DEFAULT_VIEW
  const { size, colour, window, top, sector } = search
  const view = useMemo(
    () =>
      Effect.runSync(
        viewOfSearch({ size, colour, window, top, sector }, defaults)
      ),
    [size, colour, window, top, sector, defaults]
  )
  const change = useCallback(
    (patch: MarketBubblesSearch) => {
      const next = Effect.runSync(searchOfView(patch, defaults))
      void navigate({
        search: (previous) => ({ ...previous, ...next }),
        replace: true,
        resetScroll: false,
      })
    },
    [navigate, defaults]
  )
  // A `top` the URL names that is this device's default leaves the URL, once
  // the device is known (the comment at parseMarketBubblesSearch).
  useEffect(() => {
    if (phone !== undefined && top === defaults.top) change({ top })
  }, [phone, top, defaults, change])
  return { view, change }
}

// "Session closed, showing up to 15:49:58" while no session runs.
export function SessionLabel({ frame }: { frame: BubbleFrame }) {
  if (frame._tag !== "Shown" || !frame.closed) return null
  return (
    <p role="status" className="text-warning text-xs">
      Session closed, showing up to {Effect.runSync(tapeTime(frame.end))}
    </p>
  )
}
