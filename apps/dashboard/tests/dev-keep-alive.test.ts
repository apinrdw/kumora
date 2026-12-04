import { assert, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { createServer } from "vite"

import { devKeepAlive } from "../dev-keep-alive.ts"

const devServer = Effect.acquireRelease(
  Effect.promise(() =>
    createServer({
      configFile: false,
      logLevel: "silent",
      plugins: [devKeepAlive()],
      server: { host: "127.0.0.1", port: 0, ws: false },
    }).then((server) => server.listen())
  ),
  (server) => Effect.promise(() => server.close())
)

it.effect(
  "keeps the dev server's idle sockets open past any e2e idle gap",
  () =>
    Effect.gen(function* () {
      const server = yield* devServer
      const [url] = server.resolvedUrls?.local ?? []
      const keepAlive = yield* Effect.promise(() =>
        fetch(`${url}@vite/client`).then((response) =>
          response
            .arrayBuffer()
            .then(() => response.headers.get("keep-alive") ?? "")
        )
      )

      // No e2e spec's request context sits idle for a minute.
      const timeout = Number(/timeout=(\d+)/.exec(keepAlive)?.[1])
      assert.isAtLeast(timeout, 60)
    }).pipe(Effect.scoped)
)
