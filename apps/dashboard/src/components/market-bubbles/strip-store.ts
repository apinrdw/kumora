import { Effect } from "effect"
import { useEffect, useState, useSyncExternalStore } from "react"

import type { MarketFlow } from "@/lib/bubbles"
import { marketStrip, type MarketStrip } from "@/lib/market-strip"

// The strip's figures refresh as often as the map's.
const REFRESH_MS = 1000

// The market's figures as last read, outside React: none until the day's
// backfill is in.
export interface StripStore {
  readonly figures: () => MarketStrip | undefined
  readonly read: (flow: MarketFlow) => void
  readonly subscribe: (listener: () => void) => () => void
}

const makeStripStore = Effect.sync((): StripStore => {
  let held: MarketStrip | undefined
  const listeners = new Set<() => void>()
  return {
    figures: () => held,
    read: (flow) => {
      // Before its first backfill a flow holds only the trades heard since the
      // page opened, and their sums aren't the day's.
      held =
        flow.settledBefore === Number.NEGATIVE_INFINITY
          ? undefined
          : Effect.runSync(marketStrip(flow))
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
})

/**
 * The market's figures, read from `flow` once a second into a store, so
 * that only what shows them redraws (`useStripFigures`): Market Ocean's
 * header and its Breadth pane, on the same read. Nothing is read while
 * there is no `flow`.
 */
export function useStripStore(flow: MarketFlow | undefined) {
  const [store] = useState(() => Effect.runSync(makeStripStore))
  useEffect(() => {
    if (flow === undefined) return
    store.read(flow)
    const timer = setInterval(() => store.read(flow), REFRESH_MS)
    return () => clearInterval(timer)
  }, [store, flow])
  return store
}

// `store`'s newest figures.
export const useStripFigures = (store: StripStore) =>
  useSyncExternalStore(store.subscribe, store.figures, () => undefined)
