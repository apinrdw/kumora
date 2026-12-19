import { createFileRoute } from "@tanstack/react-router"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"

import { useLoaderRefresh } from "@/components/market-live/selected-code-day"
import { MarketSummaryPage } from "@/components/market-summary/market-summary-page"
import type { MarketSummary } from "@/lib/market-summary"
import { marketSummaryFn } from "@/server/market-summary/market-summary.functions"

// Market Summary (spec apinrdw/kumora#1045): the whole market's latest
// sealed trading day, part by part.
export const Route = createFileRoute("/_app/market-summary")({
  staticData: {
    feature: "market-summary",
    crumbs: () => Effect.succeed([{ label: "Market Summary" }]),
  },
  // Declared, so the route's type doesn't depend on itself through
  // loadServerFn.
  loader: (): Promise<MarketSummary> =>
    runLoader(loadServerFn(() => marketSummaryFn())),
  head: () => ({ meta: [{ title: "Market Summary · KUMORA Terminal" }] }),
  component: MarketSummaryRoute,
})

function MarketSummaryRoute() {
  const summary: MarketSummary = Route.useLoaderData()
  // Read again a minute past 17:00 WIB, once today's seal has written its
  // Day close, and sooner while a part builds.
  // Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
  // (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
  useLoaderRefresh(summary)
  return <MarketSummaryPage summary={summary} />
}
