import { createFileRoute, redirect } from "@tanstack/react-router"
import { Effect } from "effect"

import { parseInvestorTidesSearch } from "@/lib/investor-tides-search"

// Investor Tides' path until Dec 2026. A kept link opens the page as it was left;
// the page itself gates access.
export const Route = createFileRoute("/holder-moves")({
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseInvestorTidesSearch(raw)),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/investor-tides", search, replace: true })
  },
})
