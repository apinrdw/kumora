import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

import { recordingSpawner, type FakeProcess } from "./lib/testing.mts"
import { releaseVersionFiles } from "./release-tag.mts"
import {
  e2e,
  judgeReuse,
  suiteReuse,
  testedHead,
  unitTests,
} from "./suite-reuse.mts"

// `recorded` is how the record of the tested files ended, in the jobs that keep
// one.
const job = (
  name: string,
  conclusion: string | null,
  run = "1",
  recorded = "success"
) => ({
  name,
  conclusion,
  html_url: `https://example.com/runs/${run}/${name}`,
  steps: [
    { name: "Set up job", conclusion: "success" },
    ...(name === "unit-tests" || name === "changes"
      ? [{ name: testedHead, conclusion: recorded }]
      : []),
  ],
})

type Job = ReturnType<typeof job>

// ci.yml's jobs on a run of two shards.
const ciRun = (
  over: Readonly<Record<string, string | null>> = {},
  run = "1",
  recorded = "success"
) =>
  Object.entries({
    static: "success",
    "unit-tests (1/2)": "success",
    "unit-tests (2/2)": "success",
    "unit-tests": "success",
    ...over,
  }).map(([name, conclusion]) => job(name, conclusion, run, recorded))

// The verdict on a merge of `c0ffee`, whose CI runs hold `runs`, newest first.
const judged = (
  runs: ReadonlyArray<ReadonlyArray<Job>>,
  unlikeHead: ReadonlyArray<string> = []
) =>
  judgeReuse(
    unitTests,
    { head: "c0ffee", unlikeHead, before: "ba5e", unlikeBefore: ["a.ts"] },
    () => Effect.succeed(runs)
  )

describe("judgeReuse", () => {
  it.effect("reuses the pass of a PR head with the merge's files", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([ciRun({ static: "failure" })])
      assert.isTrue(reuse)
      assert.include(why, "https://example.com/runs/1/unit-tests")
    })
  )

  it.effect.each(["failure", "cancelled", "skipped", "timed_out"])(
    "runs the tests when the PR's ended %s, whatever else passed",
    (conclusion) =>
      Effect.gen(function* () {
        const { reuse, why } = yield* judged([
          ciRun({ "unit-tests": conclusion }),
        ])
        assert.isFalse(reuse)
        assert.include(why, `ended ${conclusion}`)
      })
  )

  // What a Release bump's own check holds after taking its base's pass.
  it.effect("runs the tests when the PR's green check skipped them", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([
        [
          job("reuse", "success"),
          job(
            "unit-tests (${{ matrix.index }}/${{ matrix.total }})",
            "skipped"
          ),
          job("unit-tests", "success"),
        ],
      ])
      assert.isFalse(reuse)
      assert.include(why, "the suite never ran")
    })
  )

  it.effect("runs the tests when a shard of the PR's is missing", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([
        ciRun().filter(({ name }) => name !== "unit-tests (1/2)"),
      ])
      assert.isFalse(reuse)
      assert.include(why, "unit-tests (2/2)")
    })
  )

  // A PR's run tests GitHub's merge of it into its base. That base may have held
  // a change reverted since, or been another branch.
  it.effect("runs the tests when the PR's ran on other files", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([ciRun({}, "1", "skipped")])
      assert.isFalse(reuse)
      assert.include(why, "other files")
    })
  )

  it.effect("runs the tests when the PR's run records no files", () =>
    Effect.gen(function* () {
      const { reuse } = yield* judged([
        ciRun().map((unrecorded) => ({
          ...unrecorded,
          steps: unrecorded.steps.filter(({ name }) => name !== testedHead),
        })),
      ])
      assert.isFalse(reuse)
    })
  )

  it.effect("runs the tests when the PR's haven't ended", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* judged([ciRun({ "unit-tests": null })])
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
        ciRun(),
      ])
      assert.isTrue(reuse)
      assert.include(why, "/runs/1/")
    })
  )

  it.effect("goes by the newest run with the job", () =>
    Effect.gen(function* () {
      const { reuse } = yield* judged([
        ciRun({ "unit-tests": "failure" }, "2"),
        ciRun(),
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
          unlikeHead: ["a.ts", "b.ts"],
          before: "ba5e",
          unlikeBefore: ["a.ts"],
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
const greenPush = [
  job("reuse", "success"),
  job("changes", "success", "1", "skipped"),
  ...noAppCode.filter(({ name }) => name !== "changes"),
]

// The e2e verdict on a merge whose PR's runs on its head are `pr` and whose
// first parent's staging runs are `staging`, each newest first.
const e2eJudged = (
  given: {
    readonly pr?: ReadonlyArray<ReadonlyArray<Job>>
    readonly staging?: ReadonlyArray<ReadonlyArray<Job>>
    readonly unlikeHead?: ReadonlyArray<string>
    readonly unlikeBefore?: ReadonlyArray<string>
  } = {}
) =>
  judgeReuse(
    e2e,
    {
      head: "c0ffee",
      unlikeHead: given.unlikeHead ?? [],
      before: "ba5e",
      unlikeBefore: given.unlikeBefore ?? ["apps/web/a.ts"],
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

  it.effect("runs the suite when the PR's ran on other files", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({
        pr: [
          [
            job("changes", "success", "1", "skipped"),
            ...e2eRun().filter(({ name }) => name !== "changes"),
          ],
        ],
      })
      assert.isFalse(reuse)
      assert.include(why, "other files")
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
        unlikeBefore: ["docs/a.md", "scripts/a.mts", "apps/webhooks/a.ts"],
      })
      assert.isTrue(reuse)
      assert.include(why, "ba5e")
    })
  )

  it.effect("reuses it on a merge that differs from its PR's head", () =>
    Effect.gen(function* () {
      const { reuse } = yield* e2eJudged({
        unlikeHead: ["apps/web/other-pr.ts"],
        staging: [greenPush],
        unlikeBefore: ["docs/a.md"],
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
    ".node-version",
    ".github/workflows/e2e.yml",
    "package.json",
    "turbo.json",
  ])("runs the suite when %s changed", (file) =>
    Effect.gen(function* () {
      const { reuse, why } = yield* e2eJudged({
        pr: [noAppCode],
        staging: [greenPush],
        unlikeBefore: ["docs/a.md", file],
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
        unlikeBefore: ["docs/a.md"],
      })
      assert.isFalse(reuse)
    })
  )

  it.effect("never reuses the unit tests' pass this way", () =>
    Effect.gen(function* () {
      const { reuse } = yield* judgeReuse(
        unitTests,
        {
          head: "c0ffee",
          unlikeHead: [],
          before: "ba5e",
          unlikeBefore: ["docs/a.md"],
        },
        (_, event) =>
          event === "push"
            ? Effect.die("looked at staging")
            : Effect.succeed([])
      )
      assert.isFalse(reuse)
    })
  )
})

// What a Release bump's merge leaves of `unlikeBefore` for both suites.
describe.each([
  ["unit-tests", unitTests],
  ["e2e", e2e],
] as const)(
  "judgeReuse of %s when only the Release version changed",
  (_, suite) => {
    const bumpJudged = (
      given: Readonly<Partial<Record<"pull_request" | "push", string | null>>>
    ) =>
      judgeReuse(
        suite,
        { head: "c0ffee", unlikeHead: [], before: "ba5e", unlikeBefore: [] },
        (_sha, event) =>
          Effect.succeed(
            event in given
              ? // Neither run holds the suite: each took an earlier pass.
                [[job(suite.job, given[event] ?? null, event)]]
              : []
          )
      )

    it.effect("reuses the previous staging commit's, never the PR's own", () =>
      Effect.gen(function* () {
        const { reuse, why } = yield* bumpJudged({
          pull_request: "success",
          push: "success",
        })
        assert.isTrue(reuse)
        assert.include(why, "ba5e")
        assert.include(why, "/runs/push/")
      })
    )

    it.effect.each([
      ["is missing", {}],
      ["failed", { push: "failure" }],
      ["was cancelled", { push: "cancelled" }],
      ["is running", { push: null }],
    ] as const)("runs the suite when that commit's %s", ([, push]) =>
      Effect.gen(function* () {
        const { reuse } = yield* bumpJudged({
          pull_request: "success",
          ...push,
        })
        assert.isFalse(reuse)
      })
    )

    it.effect("reuses the PR's where the suite ran there", () =>
      Effect.gen(function* () {
        const ran = suite === e2e ? e2eRun() : ciRun()
        const { reuse, why } = yield* judgeReuse(
          suite,
          { head: "c0ffee", unlikeHead: [], before: "ba5e", unlikeBefore: [] },
          (_sha, event) => Effect.succeed(event === "push" ? [] : [ran])
        )
        assert.isTrue(reuse)
        assert.include(why, "c0ffee")
      })
    )
  }
)

const merge = "5e1f"
const broken = { exitCode: 1, stderr: "gh: HTTP 502" }

// A list answers each call with its next, then keeps to the last.
type Answers = Readonly<
  Record<string, FakeProcess | ReadonlyArray<FakeProcess>>
>

// What git and gh answer for a merge whose files equal its PR head's and whose
// unit tests passed there, after a draft's run, each keyed by a part of its
// command. `over` answers first.
const verdictOn = Effect.fnUntraced(function* (
  over: Answers = {},
  suite: Parameters<typeof suiteReuse>[1] = unitTests,
  event: Parameters<typeof suiteReuse>[3] = "push"
) {
  const passed: Answers = {
    "rev-list": { stdout: `${merge} ba5e c0ffee\n` },
    diff: { stdout: "" },
    "actions/workflows/ci.yml/runs?head_sha=c0ffee&event=pull_request&": {
      stdout: JSON.stringify({ workflow_runs: [{ id: 2 }, { id: 1 }] }),
    },
    "actions/runs/2/jobs": {
      stdout: JSON.stringify({ jobs: [job("unit-tests (draft)", "skipped")] }),
    },
    "actions/runs/1/jobs": {
      stdout: JSON.stringify({ jobs: ciRun() }),
    },
  }
  const asked = new Map<string, number>()
  const spawner = recordingSpawner(({ args }) => {
    const line = args.map(String).join(" ")
    const [part, answer] =
      [...Object.entries(over), ...Object.entries(passed)].find(([one]) =>
        line.includes(one)
      ) ?? []
    if (part === undefined || answer === undefined)
      return { exitCode: 1, stderr: `not faked: ${line}` }
    const answers = [answer].flat()
    const nth = asked.get(part) ?? 0
    asked.set(part, nth + 1)
    return answers[Math.min(nth, answers.length - 1)] as FakeProcess
  })
  const fiber = yield* Effect.forkChild(
    suiteReuse("/repo", suite, merge, event).pipe(Effect.provide(spawner.layer))
  )
  yield* TestClock.adjust("1 hour")
  const { reuse, why } = yield* Fiber.join(fiber)
  const lines = spawner.calls.map(({ args }) => args.map(String).join(" "))
  return { reuse, why, lines }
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

const manifest = (version: string, script = "vp build") =>
  JSON.stringify({ name: "app", version, scripts: { build: script } }, null, 2)

// A Release bump's merge into staging, or GitHub's test merge of its open PR.
// Neither the bump's head nor ba5e has a run until `over` lists one.
const bump = (over: Answers = {}): Answers => ({
  ...over,
  "ba5e 5e1f": { stdout: `${releaseVersionFiles.join("\0")}\0` },
  "show ba5e:": { stdout: manifest("0.7.81") },
  "show 5e1f:": { stdout: manifest("0.7.82") },
  "head_sha=c0ffee": { stdout: JSON.stringify({ workflow_runs: [] }) },
  "head_sha=ba5e": { stdout: JSON.stringify({ workflow_runs: [] }) },
})

// ba5e's push run of each suite's workflow, whose job ended `conclusion`.
const basePush = (
  suite: Parameters<typeof suiteReuse>[1],
  conclusion: string | null
): Answers => ({
  [`${suite.workflow}/runs?head_sha=ba5e&event=push&branch=staging&`]: {
    stdout: JSON.stringify({ workflow_runs: [{ id: 4 }] }),
  },
  "actions/runs/4/jobs": {
    stdout: JSON.stringify({ jobs: [job(suite.job, conclusion, "4")] }),
  },
})

describe.each([
  ["unit-tests", unitTests],
  ["e2e", e2e],
] as const)("suiteReuse of %s on a Release bump's merge", (_, suite) => {
  it.effect("reuses the previous staging commit's pass", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn(
        bump(basePush(suite, "success")),
        suite
      )
      assert.isTrue(reuse, why)
      assert.include(why, "/runs/4/")
    })
  )

  it.effect("runs the suite when another line changed with the version", () =>
    Effect.gen(function* () {
      const { reuse, why } = yield* verdictOn(
        {
          "show 5e1f:package.json": { stdout: manifest("0.7.82", "vp dev") },
          ...bump(basePush(suite, "success")),
        },
        suite
      )
      assert.isFalse(reuse)
      assert.include(why, "such as package.json")
    })
  )
})

// Each poll's answer for ba5e's newest push run.
const polled = (...runs: ReadonlyArray<string | undefined>) =>
  runs.map((status) => ({
    stdout: JSON.stringify({
      workflow_runs:
        status === undefined
          ? []
          : [{ status, conclusion: null, html_url: "https://example.com/4" }],
    }),
  }))
const newestPush = "head_sha=ba5e&branch=staging&event=push&per_page=1"

describe.each([
  ["unit-tests", unitTests],
  ["e2e", e2e],
] as const)("suiteReuse of %s on a PR", (_, suite) => {
  const onPr = (over: Answers) => verdictOn(bump(over), suite, "pull_request")

  it.effect("takes the pass of the commit a Release bump sits on", () =>
    Effect.gen(function* () {
      const { reuse, why, lines } = yield* onPr({
        ...basePush(suite, "success"),
        [newestPush]: polled("completed"),
      })
      assert.isTrue(reuse, why)
      assert.include(why, "/runs/4/")
      // The PR's own newest run is the one asking.
      assert.notMatch(lines.join("\n"), /head_sha=c0ffee/)
    })
  )

  it.effect("waits for that commit's run, listed or not yet", () =>
    Effect.gen(function* () {
      const { reuse, why, lines } = yield* onPr({
        ...basePush(suite, "success"),
        [newestPush]: polled(
          undefined,
          "queued",
          ...Array.from({ length: 60 }, () => "in_progress"),
          "completed"
        ),
      })
      assert.isTrue(reuse, why)
      assert.lengthOf(
        lines.filter((line) => line.includes(newestPush)),
        63
      )
    })
  )

  it.effect.each(["failure", "cancelled", "timed_out"])(
    "runs the suite when that commit's ended %s",
    (conclusion) =>
      Effect.gen(function* () {
        const { reuse, why } = yield* onPr({
          ...basePush(suite, conclusion),
          [newestPush]: polled("in_progress", "completed"),
        })
        assert.isFalse(reuse)
        assert.include(why, `ended ${conclusion}`)
      })
  )

  it.effect.each([
    ["never ran", { [newestPush]: polled(undefined) }],
    [
      "never ends",
      { ...basePush(suite, null), [newestPush]: polled("in_progress") },
    ],
  ] as const)("runs the suite when that commit's %s", ([, over]) =>
    Effect.gen(function* () {
      const { reuse } = yield* onPr(over)
      assert.isFalse(reuse)
    })
  )

  it.effect.each([newestPush, "actions/runs/4/jobs"])(
    "runs the suite when %s can't be read",
    (part) =>
      Effect.gen(function* () {
        const { reuse, why } = yield* onPr({
          ...basePush(suite, "success"),
          [newestPush]: polled("completed"),
          [part]: broken,
        })
        assert.isFalse(reuse)
        assert.include(why, "the lookup failed")
      })
  )

  it.effect.each([
    [
      "changes another line with the version",
      { "show 5e1f:package.json": { stdout: manifest("0.7.82", "vp dev") } },
    ],
    [
      "changes another file with the version",
      {
        "ba5e 5e1f": {
          stdout: `${[...releaseVersionFiles, "docs/a.md"].join("\0")}\0`,
        },
      },
    ],
    [
      "leaves one version file behind",
      { "ba5e 5e1f": { stdout: `${releaseVersionFiles[0]}\0` } },
    ],
    ["changes only docs", { "ba5e 5e1f": { stdout: "docs/a.md\0" } }],
    ["changes nothing", { "ba5e 5e1f": { stdout: "" } }],
  ] as const)("runs the suite, asking GitHub nothing, when it %s", ([, over]) =>
    Effect.gen(function* () {
      const { reuse, why, lines } = yield* verdictOn(
        { ...over, ...bump(basePush(suite, "success")), ...over },
        suite,
        "pull_request"
      )
      assert.isFalse(reuse)
      assert.include(why, "no Release bump")
      assert.notMatch(lines.join("\n"), /^api /m)
    })
  )
})
