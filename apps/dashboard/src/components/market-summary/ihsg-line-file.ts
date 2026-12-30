import { clientRuntime } from "@workspace/client"
import { Effect } from "effect"
import { lazy } from "react"

import { loadChartFile } from "@/lib/chart-file"

// The line chart's file, loaded once a page load, whichever of the two below
// asks first: a second load of a missing file would fail while the first
// waits for its reload.
const file = Effect.runSync(
  Effect.cached(loadChartFile(() => import("./ihsg-line")))
)

/** IHSG's 1-minute line, in its own chunk with TanStack Charts. */
export const IhsgLine = lazy(() => clientRuntime.runPromise(file))

/**
 * Starts the line chart's file, so it arrives while the candles do. A failure
 * is left to `IhsgLine`: a day with no candles never needs the file.
 */
export const startIhsgLine = Effect.ignore(file)
