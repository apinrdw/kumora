import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

import { recordingSpawner, type FakeProcess } from "./lib/testing.mts"
import { judgeReuse, suiteReuse, unitTests } from "./suite-reuse.mts"

const job = (name: string, conclusion: string | null, run = "1") => ({
  name,
  conclusion,
  html_url: `https://example.com/runs/${run}/${name}`,
})

type Job = ReturnType<typeof job>

// The verdict on a merge of `c0ffee`, whose CI runs hold `runs`, newest first.
const judged = (
  runs: ReadonlyArray<ReadonlyArray<Job>>,
  changed: ReadonlyArray<string> = []
) =>
  judgeReuse(unitTests, { head: "c0ffee", changed }, () => Effect.succeed(runs))

describe("judgeReuse", () => {
  it.effect("reuses the pass of a PR head with the merge's files", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([
        [job("static", "failure"), job("unit-tests", "success")],
      ])
      assert.isTrue(reuse)
      assert.include(why, "https://example.com/runs/1/unit-tests")
    })
  )

  it.effect.each(["failure", "cancelled", "skipped", "timed_out"])(
    "runs the tests when the PR's ended %s, whatever else passed",
    (conclusion) =>
      Effect.gen(function* () {
        const { reuse, why } = yield* judged([
          [job("static", "success"), job("unit-tests", conclusion)],
        ])
        assert.isFalse(reuse)
        assert.include(why, `ended ${conclusion}`)
      })
  )

  it.effect("runs the tests when the PR's haven't ended", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([[job("unit-tests", null)]])
      assert.isFalse(reuse)
      assert.include(why, "hasn't ended")
    })
  )

  it.effect.each([
    ["no run", []],
    ["a run without the job", [[job("static", "success")]]],
    // What a draft's run holds (ci.yml's job names).
    [
      "only a draft's run",
      [
        [
          job(
            "github.event.pull_request.draft && 'unit-tests (draft)' || 'unit-tests'",
            "skipped"
          ),
        ],
      ],
    ],
  ] as const)("runs the tests when the PR has %s", ([, runs]) =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged(runs)
      assert.isFalse(reuse)
      assert.include(why, "no unit-tests job")
    })
  )

  it.effect("looks past a draft's newer run to the one with the job", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([
        [job("unit-tests (draft)", "skipped", "2")],
        [job("unit-tests", "success", "1")],
      ])
      assert.isTrue(reuse)
      assert.include(why, "/runs/1/")
    })
  )

  it.effect("goes by the newest run with the job", () =>
    Effect.gen(function* () {
      const { reuse } = yield* judged([
        [job("unit-tests", "failure", "2")],
        [job("unit-tests", "success", "1")],
      ])
      assert.isFalse(reuse)
    })
  )

  it.effect("runs the tests, asking for no run, when the files differ", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judgeReuse(
        unitTests,
        { head: "c0ffee", changed: ["a.ts", "b.ts"] },
        () => Effect.die("looked up a run")
      )
      assert.isFalse(reuse)
      assert.include(why, "2 files differ")
    })
  )

  it.effect("runs the tests on a commit that merges nothing", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judgeReuse(unitTests, undefined, () =>
        Effect.die("looked up a run")
      )
      assert.isFalse(reuse)
      assert.include(why, "no merge")
    })
  )
})

const merge = "5e1f"
const broken = { exitCode: 1, stderr: "gh: HTTP 502" }

// What git and gh answer for a merge whose files equal its PR head's and whose
// unit tests passed there, after a draft's run, each keyed by a part of its
// command. `over` answers first.
const verdictOn = Effect.fnUntraced(function* (
  over: Readonly<Record<string, FakeProcess>> = {}
) {
  const passed: Readonly<Record<string, FakeProcess>> = {
    "rev-list": { stdout: `${merge} ba5e c0ffee\n` },
    diff: { stdout: "" },
    "actions/workflows/ci.yml/runs?head_sha=c0ffee&event=pull_request&": {
      stdout: JSON.stringify({ workflow_runs: [{ id: 2 }, { id: 1 }] }),
    },
    "actions/runs/2/jobs": {
      stdout: JSON.stringify({ jobs: [job("unit-tests (draft)", "skipped")] }),
    },
    "actions/runs/1/jobs": {
      stdout: JSON.stringify({ jobs: [job("unit-tests", "success")] }),
    },
  }
  const spawner = recordingSpawner(({ args }) => {
    const line = args.map(String).join(" ")
    const answer = [...Object.entries(over), ...Object.entries(passed)].find(
      ([part]) => line.includes(part)
    )
    return answer?.[1] ?? { exitCode: 1, stderr: `not faked: ${line}` }
  })
  const fiber = yield* Effect.forkChild(
    suiteReuse("/repo", unitTests, merge).pipe(Effect.provide(spawner.layer))
  )
  yield* TestClock.adjust("1 minute")
  return yield* Fiber.join(fiber)
})

describe("suiteReuse", () => {
  it.effect("reuses the pass GitHub lists for the PR's head", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn()
      assert.isTrue(reuse)
      assert.include(why, "https://example.com/runs/1/unit-tests")
    })
  )

  it.effect("runs the tests when the merge's files differ", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn({ diff: { stdout: "a.ts\n" } })
      assert.isFalse(reuse)
      assert.include(why, "a.ts")
    })
  )

  it.effect("runs the tests on a commit with one parent", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn({
        "rev-list": { stdout: `${merge} ba5e\n` },
      })
      assert.isFalse(reuse)
      assert.include(why, "no merge")
    })
  )

  it.effect.each([
    ["git can't read the commit", "rev-list", broken],
    ["git can't compare the files", "diff", broken],
    ["GitHub lists no runs", "ci.yml/runs", broken],
    ["GitHub lists no jobs of one run", "runs/2/jobs", broken],
    ["GitHub answers something else", "ci.yml/runs", { stdout: "{}" }],
  ] as const)("runs the tests when %s", ([, part, answer]) =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn({ [part]: answer })
      assert.isFalse(reuse)
      assert.include(why, "the lookup failed")
    })
  )
})
