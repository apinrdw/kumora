import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Logger } from "effect"

import { NotFound, WorkerEnv, makeRunServerEffect } from "@workspace/server"
import { loadServerFn, runLoader } from "@workspace/server/loader"

// The real bridge, so the loader sees exactly what a server function throws.
const runServerEffect = makeRunServerEffect({
  isolate: Logger.layer([]),
  workerEnv: Layer.succeed(WorkerEnv, {}),
})

describe("runLoader", () => {
  it.effect("sends a NotFound to the route's not-found UI", () =>
    Effect.gen(function* () {
      const root = createRootRoute()
      const stock = createRoute({
        getParentRoute: () => root,
        path: "/stock",
        loader: () =>
          runLoader(
            loadServerFn(() =>
              runServerEffect(
                Effect.fail(new NotFound({ message: "no such stock" }))
              )
            )
          ),
        notFoundComponent: () => "Stock not found",
      })
      const router = createRouter({
        routeTree: root.addChildren([stock]),
        history: createMemoryHistory({ initialEntries: ["/stock"] }),
      })
      yield* Effect.promise(() => router.load())

      // The router draws notFoundComponent for the match with this status, and
      // errorComponent for one with "error".
      const match = router.state.matches.at(-1)
      assert.strictEqual(match?.routeId, "/stock")
      assert.strictEqual(match?.status, "notFound")
    })
  )
})
