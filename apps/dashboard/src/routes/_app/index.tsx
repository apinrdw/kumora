import { createFileRoute, redirect } from "@tanstack/react-router"

// The dashboard's home opens Market Ocean. It names the account's own feature,
// which every verified account may view, so the gate lets it through; Market
// Ocean then asks for its own.
export const Route = createFileRoute("/_app/")({
  staticData: { feature: "account" },
  beforeLoad: () => {
    throw redirect({ to: "/market-ocean", replace: true })
  },
})
