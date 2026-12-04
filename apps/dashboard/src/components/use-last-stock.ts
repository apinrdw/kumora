import { clientRuntime, type StockCode } from "@workspace/client"
import { Effect, Fiber } from "effect"
import { useEffect } from "react"

import { lastStock } from "@/lib/last-stock"

/**
 * While `wanted`, hands `go` the stock this browser last opened (bare
 * /stocks, Market Ocean with no code). Browser storage exists only in the
 * browser, so it reads there, after the render; a new `go` or `wanted`
 * drops a read still running. Keep `go` stable.
 */
export function useLastStock(wanted: boolean, go: (code: StockCode) => void) {
  useEffect(() => {
    if (!wanted) return
    const fiber = clientRuntime.runFork(
      Effect.flatMap(lastStock, (code) => Effect.sync(() => go(code)))
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [wanted, go])
}
