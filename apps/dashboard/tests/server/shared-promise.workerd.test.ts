// Two requests that open a page for the first time share its load: the
// second waits on the first's promise. An older workerd lost track of whose
// promise it was once V8 had optimized the code that makes it, so it took the
// second request for hung and answered 500.
// Decision: workerd is held above Alchemy's pin until Alchemy passes it
// (docs/adr/0035-workerd-is-held-above-alchemy-s-pin.md)
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schedule } from "effect"
import { compatibilityDate } from "workerd"

import { bundleWorker, freePort, serveWorkerd } from "./workerd"

const config = (
  port: number
) => `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [ (name = "main", worker = .shared) ],
  sockets = [ (name = "http", address = "127.0.0.1:${port}", http = (), service = "main") ],
);

const shared :Workerd.Worker = (
  modules = [ (name = "worker", esModule = embed "out/worker.js") ],
  compatibilityDate = "${compatibilityDate}",
);
`

layer(NodeServices.layer, { excludeTestServices: true })(
  "a promise of another request in workerd",
  (it) => {
    it.effect(
      "is waited on when optimized code made it",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "shared-promise-workerd-",
          })
          yield* bundleWorker(
            "tests/server/shared-promise-worker.ts",
            path.join(dir, "out")
          )
          const port = yield* freePort
          yield* fs.writeFileString(
            path.join(dir, "config.capnp"),
            config(port)
          )
          yield* serveWorkerd(dir)
          const ask = (route: string) =>
            Effect.tryPromise(() =>
              fetch(`http://127.0.0.1:${port}${route}`)
            ).pipe(
              Effect.flatMap((response) =>
                Effect.map(
                  Effect.promise(() => response.text()),
                  (text) => `${response.status} ${text}`
                )
              )
            )
          yield* ask("/warm").pipe(
            Effect.retry({
              schedule: Schedule.spaced("100 millis"),
              times: 100,
            })
          )

          const answers = yield* Effect.all(
            [ask("/start"), ask("/join").pipe(Effect.delay("100 millis"))],
            { concurrency: "unbounded" }
          )

          assert.deepStrictEqual(answers, ["200 loaded", "200 loaded"])
        }),
      30_000
    )
  }
)
