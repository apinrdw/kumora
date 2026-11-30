import { assert, describe, it } from "@effect/vitest"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber, FileSystem, Path } from "effect"
import { TestClock } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { awaitCi, markRefusal } from "./release-ci.mts"

const run = (status: string, conclusion: string | null = null) => ({
  status,
  conclusion,
  html_url: "https://example.com/run",
})

type Run = ReturnType<typeof run> | undefined

// Answers each poll with the next of `answers`, then keeps the last.
const judged = Effect.fnUntraced(function* (answers: ReadonlyArray<Run>) {
  let polls = 0
  const latest = Effect.sync(
    () => answers[Math.min(polls++, answers.length - 1)]
  )
  const fiber = yield* Effect.forkChild(
    Effect.result(awaitCi("c0ffee", latest))
  )
  yield* TestClock.adjust("1 hour")
  const result = yield* Fiber.join(fiber)
  if (result._tag === "Success") return "passes"
  assert.instanceOf(result.failure, CheckFailed)
  return result.failure.summary
})

describe("awaitCi", () => {
  it.effect("takes a commit whose CI run passed", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* judged([run("completed", "success")]), "passes")
    })
  )

  it.effect("waits for a run not yet listed, then for one under way", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* judged([
          undefined,
          run("queued"),
          run("in_progress"),
          run("completed", "success"),
        ]),
        "passes"
      )
    })
  )

  it.effect.each(["failure", "cancelled", "skipped", "timed_out"])(
    "refuses a run that ended %s",
    (conclusion) =>
      Effect.gen(function* () {
        assert.include(
          yield* judged([run("in_progress"), run("completed", conclusion)]),
          `ended ${conclusion}`
        )
      })
  )

  it.effect("refuses a commit CI never ran on", () =>
    Effect.gen(function* () {
      assert.match(yield* judged([undefined]), /never ran/)
    })
  )

  it.effect("refuses a run that never ends", () =>
    Effect.gen(function* () {
      assert.match(yield* judged([run("in_progress")]), /hasn't ended/)
    })
  )
})

describe("markRefusal", () => {
  it.effect.each([
    ["a refusal", new CheckFailed({ summary: "no", findings: [] }), true],
    ["a command that broke", new Error("gh: HTTP 502"), false],
  ] as const)("on %s", ([, error, marked]) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "env")
      yield* fs.writeFileString(file, "A=1\n")
      yield* Effect.flip(markRefusal(Effect.fail(error), file))
      assert.strictEqual(
        yield* fs.readFileString(file),
        marked ? "A=1\nREFUSED=true\n" : "A=1\n"
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
