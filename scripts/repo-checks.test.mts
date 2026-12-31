import { assert, describe, it } from "@effect/vitest"
import { Console, Effect } from "effect"
import { TestConsole } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { runRepoChecks } from "./repo-checks.mts"

const wrong = (finding: string) =>
  Effect.fail(new CheckFailed({ summary: "Wrong:", findings: [finding] }))

describe("runRepoChecks", () => {
  it.effect("passes when every check passes", () =>
    Effect.gen(function* () {
      yield* runRepoChecks(
        { one: Console.log("one ran"), two: Console.log("two ran") },
        []
      )
      assert.deepStrictEqual(yield* TestConsole.logLines, [
        "one ran",
        "two ran",
      ])
    })
  )

  it.effect("names every check that fails, and runs the rest", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        runRepoChecks(
          {
            one: wrong("first.ts"),
            two: Console.log("two ran"),
            three: wrong("third.ts"),
          },
          []
        )
      )
      assert.instanceOf(error, CheckFailed)
      assert.deepStrictEqual(error.findings, ["one", "three"])
      assert.deepStrictEqual(yield* TestConsole.logLines, ["two ran"])
      assert.deepStrictEqual(yield* TestConsole.errorLines, [
        "one failed:",
        "Wrong:\nfirst.ts",
        "three failed:",
        "Wrong:\nthird.ts",
      ])
    })
  )

  it.effect("a check that crashes fails the run and hides no other", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        runRepoChecks(
          {
            thrown: Effect.sync(() => JSON.parse("{")),
            unloaded: Effect.promise(
              () => import("./no-such-check.mts" as string)
            ),
            interrupted: Effect.interrupt,
            last: wrong("last.ts"),
          },
          []
        )
      )
      assert.deepStrictEqual(error.findings, [
        "thrown",
        "unloaded",
        "interrupted",
        "last",
      ])
    })
  )

  it.effect("runs only the checks it is given by name", () =>
    Effect.gen(function* () {
      yield* runRepoChecks(
        { one: wrong("first.ts"), two: Console.log("two ran") },
        ["two"]
      )
      assert.deepStrictEqual(yield* TestConsole.logLines, ["two ran"])
    })
  )

  it.effect("refuses a name that is no check, and runs nothing", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        runRepoChecks({ one: Console.log("one ran") }, ["one", "won"])
      )
      assert.include(error.message, "won")
      assert.deepStrictEqual(error.findings, ["one"])
      assert.deepStrictEqual(yield* TestConsole.logLines, [])
    })
  )
})
