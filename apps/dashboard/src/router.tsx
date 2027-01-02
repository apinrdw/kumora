import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { Effect } from "effect"

import { readAtClick } from "./lib/click-reads"
import { keepGateAnswer } from "./lib/gate-answer"
import { holdPageForReload } from "./lib/page-file"
import { stringifySearch } from "./lib/search-url"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    stringifySearch,

    scrollRestoration: true,
    defaultPreload: "intent",
  })
  Effect.runSync(holdPageForReload(router))
  Effect.runSync(keepGateAnswer(router))
  Effect.runSync(readAtClick(router))

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
