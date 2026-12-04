import { createFileRoute, useNavigate } from "@tanstack/react-router"
import type { StockCode } from "@workspace/client"
import { Effect } from "effect"
import { useCallback } from "react"

import { useLastStock } from "@/components/use-last-stock"

// Bare /stocks opens the stock this browser last opened, or Market Live Waves'
// default code. Browser storage exists only in the browser, so the redirect
// waits for it there.
export const Route = createFileRoute("/_app/stocks/")({
  staticData: {
    feature: "stocks",
    crumbs: () => Effect.succeed([{ label: "Stocks" }]),
  },
  component: StocksIndex,
})

function StocksIndex() {
  const navigate = useNavigate()
  useLastStock(
    true,
    useCallback(
      (code: StockCode) =>
        void navigate({ to: "/stocks/$code", params: { code }, replace: true }),
      [navigate]
    )
  )
  return null
}
