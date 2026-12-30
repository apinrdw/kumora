import { clientRuntime } from "@workspace/client"
import { Effect, Fiber, Predicate, Schedule } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { isHttpClientError } from "effect/http/HttpClientError"

import { signInAgain } from "./sign-in-again"

type Load = Effect.Effect<void, unknown, HttpClient>

interface LoadOptions {
  // What the log says wasn't loaded.
  readonly what?: string
  // Whether a failure says that the session ended: the recorded day GETs'
  // 401, unless the load names its own.
  readonly sessionEnded?: (error: unknown) => boolean
}

// A failure that asking again can get past: the request or its answer was
// lost on the way, or the server failed (5xx). A 401, another 4xx and a body
// that doesn't decode would come back the same.
const passing = (error: unknown) =>
  isHttpClientError(error) &&
  (error.reason._tag === "TransportError" ||
    error.reason._tag === "DecodeError" ||
    (error.response !== undefined && error.response.status >= 500))

/**
 * `request`, asked again every 15 s after a failure that `canPass`, up to 8
 * times (2 minutes); then it fails as the last one did. It goes around the
 * request alone, so what handles a failure (`Effect.onExit`,
 * `Effect.onError`) hears only the last. A load that something else asks for
 * again, as the replay cursor does a minute's book, goes without.
 */
export const askAgain = <A, E, R>(
  request: Effect.Effect<A, E, R>,
  canPass: (error: E) => boolean = passing
) =>
  request.pipe(
    Effect.tapError((error) =>
      canPass(error) ? Effect.logWarning("A load failed", error) : Effect.void
    ),
    Effect.retry({
      schedule: Schedule.spaced("15 seconds"),
      times: 8,
      while: canPass,
    })
  )

// The loads one effect started, each stopped when the effect cleans up; an
// ended session sends the visitor to sign in, and any other failure is
// logged. They run side by side, and none stops another: a recorded day asks
// for several codes' candles at once. A caller whose newer ask replaces the
// older one stops that one itself.
export function makeLoads() {
  const fibers = new Set<Fiber.Fiber<void>>()
  return {
    run: (
      load: Load,
      {
        what = "Recorded day",
        sessionEnded = Predicate.isTagged("SignInRequired"),
      }: LoadOptions = {}
    ) => {
      const fiber = clientRuntime.runFork(
        load.pipe(
          Effect.catchIf(sessionEnded, () => signInAgain),
          Effect.catchCause((cause) =>
            Effect.logWarning(`${what} not loaded`, cause)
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
export const runLoad = (load: Load, options?: LoadOptions) => {
  const loads = makeLoads()
  loads.run(load, options)
  return loads.stop
}
