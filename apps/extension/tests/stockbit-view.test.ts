import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"

import { stockbitLine } from "../src/options/stockbit-view.ts"

const SATURDAY_17 = DateTime.toEpochMillis(
  DateTime.makeUnsafe("2026-12-12T17:00:13+07:00")
)

describe("the options page's Stockbit line", () => {
  it.effect("shows when the sign-in expires, in WIB", () =>
    Effect.gen(function* () {
      const line = yield* stockbitLine({
        signIn: Option.some({ expiresAt: SATURDAY_17, signedOut: false }),
        progress: Option.none(),
      })
      assert.deepStrictEqual(line, {
        tone: "ok",
        text: "Signed in until 12 Dec 17:00 WIB, renewed after the close",
      })
    })
  )

  it.effect(
    "asks for a sign-in when the renewal could not keep it, or the walk waits on it",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* stockbitLine({
            signIn: Option.some({ expiresAt: SATURDAY_17, signedOut: true }),
            progress: Option.none(),
          }),
          {
            tone: "action",
            text: "Stockbit signed out: sign in again in the Stockbit tab. Its token expires 12 Dec 17:00 WIB.",
          }
        )
        assert.deepStrictEqual(
          yield* stockbitLine({
            signIn: Option.none(),
            progress: Option.some({ state: "paused", cause: "signed-out" }),
          }),
          {
            tone: "action",
            text: "Stockbit signed out: sign in again in the Stockbit tab.",
          }
        )
      })
  )

  it.effect("shows nothing before the worker read a sign-in", () =>
    Effect.gen(function* () {
      assert.isUndefined(
        yield* stockbitLine({ signIn: Option.none(), progress: Option.none() })
      )
    })
  )
})
