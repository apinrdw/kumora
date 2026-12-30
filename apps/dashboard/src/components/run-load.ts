import { Effect, Fiber, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"

import { marketRuntime as clientRuntime } from "./market-runtime"
import { signInAgain } from "./market-live/sign-in-again"

// The loads one effect started, each stopped when the effect cleans up; a
// 401 sends the visitor to sign in.
export function makeLoads() {
  const fibers = new Set<Fiber.Fiber<void>>()
  return {
    run: (load: Effect.Effect<void, unknown, HttpClient>) => {
      const fiber = clientRuntime.runFork(
        load.pipe(
          Effect.catchIf(
            (error) => Predicate.isTagged(error, "SignInRequired"),
            () => signInAgain
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("Recorded day not loaded", cause)
          )
        )
      )
      fibers.add(fiber)
      fiber.addObserver(() => fibers.delete(fiber))
    },
    stop: () => {
      clientRuntime.runFork(Fiber.interruptAll([...fibers]))
    },
  }
}

// Runs one load until the effect that started it cleans up.
export const runLoad = (load: Effect.Effect<void, unknown, HttpClient>) => {
  const loads = makeLoads()
  loads.run(load)
  return loads.stop
}
