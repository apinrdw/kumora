import { createFileRoute, redirect } from "@tanstack/react-router"
import { Effect } from "effect"

import { parseMarketLiveSearch } from "@/lib/market-live-search"

// Market Live Waves' path until Dec 2026, when Market Ocean took its charts,
// tape and book. A kept link opens the same code, day and event there; the
// page itself gates access.
export const Route = createFileRoute("/market-live")({
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseMarketLiveSearch(raw)),
  beforeLoad: ({ search: { code, day, event } }) => {
    throw redirect({
      to: "/market-ocean",
      search: { code, day, event },
      replace: true,
    })
  },
})
