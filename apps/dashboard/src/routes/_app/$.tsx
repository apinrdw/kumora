import { createFileRoute, notFound } from "@tanstack/react-router"
import { runLoader } from "@workspace/server/loader"
import { Effect } from "effect"

// A URL no page claims: the gate still runs, then the shell shows not found.
// It shows no data, so it counts as part of the account's own pages, which
// every verified account may view.
export const Route = createFileRoute("/_app/$")({
  staticData: { feature: "account" },
  loader: () => runLoader(Effect.die(notFound())),
})
