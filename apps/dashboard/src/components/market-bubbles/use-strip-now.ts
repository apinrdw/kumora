import { Effect } from "effect"
import { useEffect, useState } from "react"

import type { MarketFlow } from "@/lib/bubbles"
import { marketStrip, type MarketStrip } from "@/lib/market-strip"

// The strip's figures refresh as often as the map's.
const REFRESH_MS = 1000

/**
 * The market's figures each second, and the market's clock: `clockOffset`
 * ms ahead of the browser's. None while there is no `flow` to read. Market
 * Ocean Bubbles' header strip reads it, and Market Ocean reads it once for
 * its header and its Breadth pane.
 */
export function useStripNow(flow: MarketFlow | undefined, clockOffset: number) {
  const [held, setHeld] = useState<{ figures: MarketStrip; now: number }>()
  useEffect(() => {
    if (flow === undefined) return
    const read = () =>
      setHeld({
        figures: Effect.runSync(marketStrip(flow)),
        now: Date.now() + clockOffset,
      })
    read()
    const timer = setInterval(read, REFRESH_MS)
    return () => clearInterval(timer)
  }, [flow, clockOffset])
  return flow === undefined ? undefined : held
}
