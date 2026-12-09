import { createFileRoute, redirect } from "@tanstack/react-router"
import { Effect } from "effect"

import { parseMarketBubblesSearch } from "@/lib/market-bubbles-search"

// Market Ocean Bubbles' path until Dec 2026, when Market Ocean took its map.
// A kept link opens the map with the view it names; the page itself gates
// access.
export const Route = createFileRoute("/market-bubbles")({
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketBubblesSearch(raw)),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/market-ocean",
      search,
      replace: true,
    })
  },
})
