// Two requests that open a page for the first time share its load: the
// second waits on the first's promise. An older workerd lost track of whose
// promise it was once V8 had optimized the code that makes it, so it took the
// second request for hung and answered 500.
// Decision: workerd is held above Alchemy's pin until Alchemy passes it
// (docs/adr/0035-workerd-is-held-above-alchemy-s-pin.md)
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, Schedule } from "effect"

import { serveBareWorker } from "./workerd"

layer(NodeServices.layer, { excludeTestServices: true })(
  "a promise of another request in workerd",
  (it) => {
    it.effect(
      "is waited on when optimized code made it",
      () =>
        Effect.gen(function* () {
          const { url } = yield* serveBareWorker(
            "tests/server/shared-promise-worker.ts"
          )
          const ask = (route: string) =>
            Effect.tryPromise(() => fetch(`${url}${route}`)).pipe(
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
