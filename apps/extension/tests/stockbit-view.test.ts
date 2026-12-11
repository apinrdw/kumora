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
        session: Option.some({ expiresAt: SATURDAY_17, signedOut: false }),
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
        const action = {
          tone: "action",
          text: "Stockbit signed out: sign in again in the Stockbit tab.",
        }
        assert.deepStrictEqual(
          yield* stockbitLine({
            session: Option.some({ expiresAt: SATURDAY_17, signedOut: true }),
            progress: Option.none(),
          }),
          action
        )
        assert.deepStrictEqual(
          yield* stockbitLine({
            session: Option.none(),
            progress: Option.some({ state: "paused", cause: "signed-out" }),
          }),
          action
        )
      })
  )

  it.effect("shows nothing before the worker read a sign-in", () =>
    Effect.gen(function* () {
      assert.isUndefined(
        yield* stockbitLine({ session: Option.none(), progress: Option.none() })
      )
    })
  )
})
