import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

import { recordingSpawner, type FakeProcess } from "./lib/testing.mts"
import { e2e, judgeReuse, suiteReuse, unitTests } from "./suite-reuse.mts"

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
  judgeReuse(
    unitTests,
    { head: "c0ffee", changed, before: "ba5e", moved: [] },
    () => Effect.succeed(runs)
  )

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
        {
          head: "c0ffee",
          changed: ["a.ts", "b.ts"],
          before: "ba5e",
          moved: [],
        },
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

// e2e.yml's jobs on a run of a two-project matrix.
const e2eRun = (
  over: Readonly<Record<string, string | null>> = {},
  run = "1"
) =>
  Object.entries({
    changes: "success",
    "e2e (chromium 1/2)": "success",
    "e2e (chromium 2/2)": "success",
    "e2e (cold-day 1/1)": "success",
    e2e: "success",
    ...over,
  }).map(([name, conclusion]) => job(name, conclusion, run))

// A PR with no app code: GitHub shows the skipped matrix job's name unevaluated.
const noAppCode = [
  job("changes", "success"),
  job("e2e", "success"),
  job(
    "e2e (${{ matrix.projects }} ${{ matrix.index }}/${{ matrix.total }})",
    "skipped"
  ),
]

// A staging push that reused a pass, or that ran the suite, looks the same to
// the next: its own green e2e.
const greenPush = [job("reuse", "success"), ...noAppCode]

// The e2e verdict on a merge whose PR's runs on its head are `pr` and whose
// first parent's staging runs are `staging`, each newest first.
const e2eJudged = (
  given: {
    readonly pr?: ReadonlyArray<ReadonlyArray<Job>>
    readonly staging?: ReadonlyArray<ReadonlyArray<Job>>
    readonly changed?: ReadonlyArray<string>
    readonly moved?: ReadonlyArray<string>
  } = {}
) =>
  judgeReuse(
    e2e,
    {
      head: "c0ffee",
      changed: given.changed ?? [],
      before: "ba5e",
      moved: given.moved ?? ["apps/web/a.ts"],
    },
    (sha, event) =>
      event === "pull_request" && sha === "c0ffee"
        ? Effect.succeed(given.pr ?? [])
        : event === "push" && sha === "ba5e"
          ? Effect.succeed(given.staging ?? [])
          : Effect.die(`looked up ${event} runs on ${sha}`)
  )

describe("judgeReuse of e2e from the PR's head", () => {
  it.effect("reuses a run whose every suite job passed", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({ pr: [e2eRun()] })
      assert.isTrue(reuse)
      assert.include(why, "https://example.com/runs/1/e2e")
    })
  )

  it.effect("runs the suite when the green e2e had no app code to test", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({ pr: [noAppCode] })
      assert.isFalse(reuse)
      assert.include(why, "the suite never ran")
    })
  )

  it.effect.each([
    ["a suite job that failed", { "e2e (chromium 2/2)": "failure" }],
    ["a suite job that was cancelled", { "e2e (cold-day 1/1)": "cancelled" }],
    ["a suite job still running", { "e2e (cold-day 1/1)": null }],
    ["a red e2e", { e2e: "failure" }],
    ["an e2e still running", { e2e: null }],
  ] as const)("runs the suite on %s", ([, over]) =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({ pr: [e2eRun(over)] })
      assert.isFalse(reuse)
    })
  )

  it.effect("runs the suite when a shard of the matrix is missing", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({
        pr: [e2eRun().filter(({ name }) => name !== "e2e (chromium 1/2)")],
      })
      assert.isFalse(reuse)
      assert.include(why, "chromium")
    })
  )

  it.effect("pieces no pass together from two runs", () =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({
        pr: [
          [job("changes", "success", "2"), job("e2e", "success", "2")],
          e2eRun(),
        ],
      })
      assert.isFalse(reuse)
    })
  )

  // The e2e job isn't created until the suite ends.
  it.effect("runs the suite while a newer run on the head is under way", () =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({
        pr: [
          [job("changes", "success"), job("e2e (chromium 1/2)", null)],
          e2eRun(),
        ],
      })
      assert.isFalse(reuse)
    })
  )
})

describe("judgeReuse of e2e from the previous staging commit", () => {
  it.effect("reuses its pass when only files e2e can't see changed", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({
        pr: [noAppCode],
        staging: [greenPush],
        moved: ["docs/a.md", "scripts/a.mts", "apps/webhooks/a.ts"],
      })
      assert.isTrue(reuse)
      assert.include(why, "ba5e")
    })
  )

  it.effect("reuses it on a merge that differs from its PR's head", () =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({
        changed: ["apps/web/other-pr.ts"],
        staging: [greenPush],
        moved: ["docs/a.md"],
      })
      assert.isTrue(reuse)
    })
  )

  it.effect.each([
    "apps/web/a.ts",
    "apps/dashboard/a.ts",
    "apps/extension/a.ts",
    "apps/e2e/tests/a.spec.ts",
    "packages/server/src/a.ts",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".bun-version",
    ".github/workflows/e2e.yml",
    "package.json",
    "turbo.json",
  ])("runs the suite when %s changed", (file) =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({
        pr: [noAppCode],
        staging: [greenPush],
        moved: ["docs/a.md", file],
      })
      assert.isFalse(reuse)
      assert.include(why, file)
    })
  )

  it.effect.each([
    ["failed", [[job("e2e", "failure")]]],
    ["was cancelled", [[job("e2e", "cancelled")]]],
    ["is running", [[job("changes", "success")]]],
    ["is missing", []],
  ] as const)("runs the suite when that commit's e2e %s", ([, staging]) =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({
        pr: [noAppCode],
        staging,
        moved: ["docs/a.md"],
      })
      assert.isFalse(reuse)
    })
  )

  it.effect("never reuses the unit tests' pass this way", () =>
    Effect.gen(function* () {
      const { reuse } = yield* judgeReuse(
        unitTests,
        { head: "c0ffee", changed: [], before: "ba5e", moved: ["docs/a.md"] },
        (_, event) =>
          event === "push"
            ? Effect.die("looked at staging")
            : Effect.succeed([])
      )
      assert.isFalse(reuse)
    })
  )
})

const merge = "5e1f"
const broken = { exitCode: 1, stderr: "gh: HTTP 502" }

// What git and gh answer for a merge whose files equal its PR head's and whose
// unit tests passed there, after a draft's run, each keyed by a part of its
// command. `over` answers first.
const verdictOn = Effect.fnUntraced(function* (
  over: Readonly<Record<string, FakeProcess>> = {},
  suite: Parameters<typeof suiteReuse>[1] = unitTests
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
    suiteReuse("/repo", suite, merge).pipe(Effect.provide(spawner.layer))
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
      const { reuse, why } = yield* verdictOn({ diff: { stdout: "a.ts\0" } })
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

describe("suiteReuse of e2e", () => {
  // A merge of docs alone, onto a staging commit whose e2e passed.
  const docsMerge: Readonly<Record<string, FakeProcess>> = {
    "ba5e 5e1f": { stdout: "docs/a.md\0" },
    "e2e.yml/runs?head_sha=c0ffee&event=pull_request&": {
      stdout: JSON.stringify({ workflow_runs: [{ id: 3 }] }),
    },
    "e2e.yml/runs?head_sha=ba5e&event=push&branch=staging&": {
      stdout: JSON.stringify({ workflow_runs: [{ id: 4 }] }),
    },
    "actions/runs/3/jobs": { stdout: JSON.stringify({ jobs: noAppCode }) },
    "actions/runs/4/jobs": { stdout: JSON.stringify({ jobs: greenPush }) },
  }

  it.effect("reuses the previous staging commit's push run", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn(docsMerge, e2e)
      assert.isTrue(reuse, why)
    })
  )

  it.effect("runs the suite on a merge of the lockfile alone", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn(
        { ...docsMerge, "ba5e 5e1f": { stdout: "pnpm-lock.yaml\0" } },
        e2e
      )
      assert.isFalse(reuse)
      assert.include(why, "pnpm-lock.yaml")
    })
  )

  it.effect.each([
    "ba5e 5e1f",
    "e2e.yml/runs?head_sha=c0ffee&event=pull_request&",
    "e2e.yml/runs?head_sha=ba5e&event=push&branch=staging&",
    "actions/runs/4/jobs",
  ])("runs the suite when %s can't be read", (part) =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn(
        { ...docsMerge, [part]: broken },
        e2e
      )
      assert.isFalse(reuse)
      assert.include(why, "the lookup failed")
    })
  )
})
