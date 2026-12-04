import { createServerFn } from "@tanstack/react-start"
import { runServerEffect } from "@workspace/server"
import { DateTime, Effect } from "effect"

import { closedMarketAt } from "./closed-market.ts"
import { marketClockOffset, withMarketClock } from "./market-clock.ts"

// /market-ocean's loader: Market Live Waves' closed market, and how far the
// market clock runs ahead of the Worker's, as Market Ocean Bubbles' loader
// gives it, for the map's windows and its backfill's timing.
export const marketOceanFn = createServerFn({ method: "GET" }).handler(() =>
  runServerEffect(
    Effect.all({
      market: withMarketClock(Effect.flatMap(DateTime.now, closedMarketAt)),
      clockOffset: marketClockOffset,
    }).pipe(
      Effect.map(({ market, clockOffset }) => ({ ...market, clockOffset }))
    )
  )
)
