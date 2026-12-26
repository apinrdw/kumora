import { assert, describe, it } from "@effect/vitest"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber, FileSystem, Path } from "effect"
import { TestClock } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { recordingSpawner } from "./lib/testing.mts"
import { awaitRun, awaitStagingRuns, markRefusal } from "./release-ci.mts"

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
    Effect.result(awaitRun("e2e", "c0ffee", latest))
  )
  yield* TestClock.adjust("1 hour")
  const result = yield* Fiber.join(fiber)
  if (result._tag === "Success") return "passes"
  assert.instanceOf(result.failure, CheckFailed)
  return result.failure.summary
})

describe("awaitRun", () => {
  it.effect("takes a commit whose run passed", () =>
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

  it.effect("refuses a commit the workflow never ran on", () =>
    Effect.gen(function* () {
      assert.match(yield* judged([undefined]), /e2e never ran/)
    })
  )

  it.effect("refuses a run that never ends", () =>
    Effect.gen(function* () {
      assert.match(yield* judged([run("in_progress")]), /hasn't ended/)
    })
  )
})

// Judges a commit whose staging push has these runs, by their workflow.
const stagingJudged = Effect.fnUntraced(function* (
  runs: Readonly<Record<string, Run>>
) {
  const spawner = recordingSpawner(({ args }) => {
    const line = args.map(String).join(" ")
    const [workflow, latest] =
      Object.entries(runs).find(([file]) =>
        line.includes(
          `workflows/${file}/runs?head_sha=c0ffee&branch=staging&event=push&`
        )
      ) ?? []
    return workflow === undefined
      ? { exitCode: 1, stderr: `not faked: ${line}` }
      : {
          stdout: JSON.stringify({
            workflow_runs: latest === undefined ? [] : [latest],
          }),
        }
  })
  const fiber = yield* Effect.forkChild(
    Effect.result(awaitStagingRuns("/repo", "c0ffee")).pipe(
      Effect.provide(spawner.layer)
    )
  )
  yield* TestClock.adjust("1 hour")
  const result = yield* Fiber.join(fiber)
  return result._tag === "Success" ? "passes" : result.failure
})

const green = run("completed", "success")
const red = run("completed", "failure")

describe("awaitStagingRuns", () => {
  it.effect("takes a commit whose CI and e2e both passed", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* stagingJudged({ "ci.yml": green, "e2e.yml": green }),
        "passes"
      )
    })
  )

  it.effect.each([
    [
      "CI run failed",
      { "ci.yml": red, "e2e.yml": green },
      /CI .*ended failure/,
    ],
    [
      "e2e run failed",
      { "ci.yml": green, "e2e.yml": red },
      /e2e .*ended failure/,
    ],
    ["e2e never ran", { "ci.yml": green, "e2e.yml": undefined }, /e2e never/],
    [
      "CI run failed while e2e's goes on",
      { "ci.yml": red, "e2e.yml": run("in_progress") },
      /CI .*ended failure/,
    ],
  ] as const)("refuses a commit whose %s", ([, runs, reason]) =>
    Effect.gen(function* () {
      const failure = yield* stagingJudged(runs)
      assert.instanceOf(failure, CheckFailed)
      assert.match(failure.summary, reason)
    })
  )

  // Only a CheckFailed deletes the tag (markRefusal).
  it.effect("refuses nothing when a result can't be read", () =>
    Effect.gen(function* () {
      const failure = yield* stagingJudged({ "ci.yml": green })
      assert.notStrictEqual(failure, "passes")
      assert.notInstanceOf(failure, CheckFailed)
    })
  )
})

// CI's slowest path is one job of 15 minutes; e2e's is reuse, suite and e2e.
it.effect("waits past the 22 minutes e2e's jobs may take in turn", () =>
  Effect.gen(function* () {
    let polls = 0
    const slow = Effect.sync(() =>
      polls++ < 27 * 4 ? run("in_progress") : green
    )
    const fiber = yield* Effect.forkChild(awaitRun("e2e", "c0ffee", slow))
    yield* TestClock.adjust("1 hour")
    yield* Fiber.join(fiber)
  })
)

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
