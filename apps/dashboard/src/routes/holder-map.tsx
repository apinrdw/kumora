import { createFileRoute, redirect } from "@tanstack/react-router"
import { Effect } from "effect"

import { parseInvestorHarborSearch } from "@/lib/investor-harbor-search"

// Investor Harbor's path until Dec 2026. A kept link opens the page as it was left;
// the page itself gates access.
export const Route = createFileRoute("/holder-map")({
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseInvestorHarborSearch(raw)),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/investor-harbor", search, replace: true })
  },
})
