// A workflow job that runs a packages/deploy entry point imports its
// dependencies, so it has to install them first on a clean runner. CI runs the
// same checks as `vp run check`, one root `check:*` script per job. Only
// e2e.yml's suite jobs run e2e, on the free runner, behind one required `e2e`
// job, which a push to main also runs for a Sync PR's head and a push to
// staging for a Release tag's commit.
// Workflows are read as YAML, so comments and layout never change a verdict.
// Decision: e2e runs on GitHub's free runners; local evidence is video only
// (docs/adr/0024-e2e-runs-on-github-s-free-runners-and-local-evidence-is-video-only.md)
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess } from "effect/process"
import { compileFunction } from "node:vm"
import { parse } from "yaml"

import { isSetup } from "../apps/e2e/support/projects.ts"
import { collect } from "./lib/command.mts"
import { expand } from "./lib/testing.mts"
import { longestWait } from "./lib/pushed-run.mts"
import { releaseVersionFiles } from "./release-tag.mts"
import {
  appCode,
  e2e as e2eSuite,
  testedHead,
  unitTests,
} from "./suite-reuse.mts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })
)

// A number, or an expression that gives one.
const Minutes = Schema.Union([Schema.Number, Schema.String])

const Step = Schema.Struct({
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  uses: Schema.optional(Schema.String),
  run: Schema.optional(Schema.String),
  if: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  "continue-on-error": Schema.optional(Schema.Boolean),
  "timeout-minutes": Schema.optional(Minutes),
})
type Step = typeof Step.Type

const Job = Schema.Struct({
  name: Schema.optional(Schema.String),
  if: Schema.optional(Schema.String),
  needs: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.String)])
  ),
  "runs-on": Schema.optional(Schema.String),
  permissions: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  outputs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  "timeout-minutes": Schema.optional(Minutes),
  strategy: Schema.optional(
    Schema.Struct({
      matrix: Schema.Struct({
        include: Schema.optional(
          Schema.Array(
            Schema.Struct({
              // e2e.yml's, then ci.yml's.
              projects: Schema.optional(Schema.String),
              packages: Schema.optional(Schema.String),
              index: Schema.Number,
              total: Schema.Number,
            })
          )
        ),
      }),
    })
  ),
  steps: Schema.optional(Schema.Array(Step)),
})

const Workflow = Schema.Struct({
  on: Schema.Record(Schema.String, Schema.Unknown),
  permissions: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  concurrency: Schema.optional(Schema.Struct({ group: Schema.String })),
  jobs: Schema.Record(Schema.String, Job),
})

const readWorkflow = Effect.fn("readWorkflow")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* Schema.decodeUnknownEffect(Workflow)(
    parse(yield* fs.readFileString(file))
  )
})

const workflowsDir = Effect.map(Path.Path, (path) =>
  path.resolve(import.meta.dirname, "../.github/workflows")
)

const ciWorkflow = Effect.flatMap(workflowsDir, (dir) =>
  readWorkflow(`${dir}/ci.yml`)
)

const releaseWorkflow = Effect.flatMap(workflowsDir, (dir) =>
  readWorkflow(`${dir}/release.yml`)
)

const e2eWorkflow = Effect.flatMap(workflowsDir, (dir) =>
  readWorkflow(`${dir}/e2e.yml`)
)

// Each job's steps, by job name.
const jobSteps = (workflow: typeof Workflow.Type) =>
  new Map(
    Object.entries(workflow.jobs).map(([name, job]) => [name, job.steps ?? []])
  )

const runs = (step: Step, pattern: RegExp) => pattern.test(step.run ?? "")

// The `github` context of each event that starts ci.yml or e2e.yml.
const pushTo = (branch: string, sha = "c0ffee") => ({
  event_name: "push",
  ref: `refs/heads/${branch}`,
  sha,
  event: {},
})
const pullRequest = (
  number: number,
  draft = false,
  base_ref = "staging",
  changed_files = 7,
  additions = 90
) => ({
  event_name: "pull_request",
  ref: `refs/pull/${number}/merge`,
  base_ref,
  sha: "c0ffee",
  event: { pull_request: { number, draft, changed_files, additions } },
})
// A Release bump: one line in each of its files. The workflows' own counts,
// which GitHub's event gives before any checkout, are tied to the list here.
const bumped = releaseVersionFiles.length
const bump = pullRequest(7, false, "staging", bumped, bumped)

// The events that ask for an earlier pass, then those that never do. The judge
// installs first, so an ordinary PR must not wait for it.
const askers = [pushTo("staging"), bump]
const others = [
  pushTo("main"),
  pullRequest(7),
  // One file, or one line, more than a Release bump.
  pullRequest(7, false, "staging", bumped + 1, bumped + 1),
  pullRequest(7, false, "staging", bumped, bumped + 1),
  // The bump's shape in a PR into another branch: a Hotfix, or a stacked PR.
  pullRequest(7, false, "main", bumped, bumped),
  pullRequest(7, false, "feat/a", bumped, bumped),
]

const asks = (condition: string | undefined, github: unknown) =>
  expand(`\${{ ${condition} }}`, { github })

// A job's or step's timeout on an event.
const minutes = (
  timed: { readonly "timeout-minutes"?: number | string } | undefined,
  github: unknown
) => Number(expand(String(timed?.["timeout-minutes"]), { github }))

// The rows of a matrix whose projects lack a shard, or hold one twice.
const missingShards = (
  matrix: ReadonlyArray<{
    readonly projects?: string | undefined
    readonly index: number
    readonly total: number
  }>
) =>
  matrix.filter(({ projects, total }) => {
    const indexes = matrix
      .filter((row) => row.projects === projects)
      .map(({ index }) => index)
      .sort((a, b) => a - b)
    return (
      indexes.length !== total || indexes.some((index, at) => index !== at + 1)
    )
  })

// How ci.yml's jobs before unit-tests ended.
const ciEnded = (result: string, reused: string | undefined) => ({
  reuse: { result, outputs: { reused } },
})

// How a summary job's one shell step ends, by its `needs`.
const summary = (step: Step | undefined, needs: unknown) =>
  Effect.map(
    collect(
      ChildProcess.make("bash", ["-c", step?.run ?? ""], {
        env: Object.fromEntries(
          Object.entries(step?.env ?? {}).map(([name, value]) => [
            name,
            expand(value, { needs }),
          ])
        ),
      })
    ),
    ({ exitCode }) => (exitCode === 0 ? "pass" : "fail")
  )

// How e2e.yml's jobs before the summary ended.
const ended = (
  changes: string,
  app: string | undefined,
  reuse: string,
  reused: string | undefined
) => ({
  changes: { result: changes, outputs: { app } },
  reuse: { result: reuse, outputs: { reused } },
})

const judgeCall = (suite: string) =>
  `node scripts/judge-suite-reuse.mts ${suite} "$GITHUB_SHA" "$GITHUB_EVENT_NAME" "$GITHUB_OUTPUT"`

// A job's name expression that keeps its own name off a draft's skipped run.
const nameOffDrafts = (job: string) =>
  `\${{ github.event.pull_request.draft && '${job} (draft)' || '${job}' }}`

layer(NodeServices.layer)("workflow dependencies", (it) => {
  it.effect(
    "every job running a packages/deploy entry point installs dependencies first",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const dir = yield* workflowsDir
        const files = yield* fs.readDirectory(dir)
        let checked = 0
        const missing: Array<string> = []
        for (const file of files.filter((name) => name.endsWith(".yml"))) {
          const jobs = jobSteps(yield* readWorkflow(`${dir}/${file}`))
          for (const [job, steps] of jobs) {
            const deploy = steps.findIndex((step) =>
              runs(step, /\bpackages\/deploy\/src\//)
            )
            if (deploy === -1) continue
            checked++
            const installs = steps.findIndex((step) =>
              runs(step, /\bvp install\b/)
            )
            if (installs === -1 || installs > deploy) {
              missing.push(`${file} ${job}`)
            }
          }
        }
        assert.isAbove(checked, 0, "found a job running packages/deploy")
        assert.deepStrictEqual(missing, [])
      })
  )

  it.effect("CI runs each root check:* script in a job of its own", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { scripts } = yield* Schema.decodeEffect(Manifest)(
        yield* fs.readFileString(
          path.resolve(import.meta.dirname, "../package.json")
        )
      )
      const perJob = [...jobSteps(yield* ciWorkflow).values()]
        .map((steps) =>
          steps.flatMap((step) =>
            [
              ...(step.run ?? "").matchAll(/\bvp run (check(?::[\w-]+)?)\b/g),
            ].map(([, script]) => script as string)
          )
        )
        .filter((checks) => checks.length > 0)
      const parts = Object.keys(scripts).filter((name) =>
        name.startsWith("check:")
      )
      assert.isAbove(parts.length, 0, "found a root check:* script")
      assert.deepStrictEqual(
        perJob.map((checks) => checks.join(", ")).sort(),
        parts.sort()
      )
    })
  )

  it.effect(
    "each CI job running a check:* script starts the turbo cache, pinned to a commit, first",
    () =>
      Effect.gen(function* () {
        let checked = 0
        const missing: Array<string> = []
        for (const [job, steps] of jobSteps(yield* ciWorkflow)) {
          const check = steps.findIndex((step) =>
            runs(step, /\bvp run check(?::[\w-]+)?\b/)
          )
          if (check === -1) continue
          checked++
          const caches = steps.findIndex((step) =>
            /^rharkor\/caching-for-turbo@[0-9a-f]{40}$/.test(step.uses ?? "")
          )
          if (caches === -1 || caches > check) missing.push(job)
        }
        assert.isAbove(checked, 0, "found a job running a check:* script")
        assert.deepStrictEqual(missing, [])
      })
  )

  // Pushes sharing a group cancel each other's runs, even with
  // cancel-in-progress off: GitHub keeps one run pending per group.
  it.effect("no push to staging cancels another's CI run", () =>
    Effect.gen(function* () {
      assert.include(
        (yield* ciWorkflow).concurrency?.group,
        "github.event_name == 'push' && github.sha"
      )
    })
  )

  // Decision: a staging commit or a Release bump reuses an earlier pass
  // (docs/adr/0028-a-staging-commit-or-a-release-bump-reuses-an-earlier-pass.md)
  it.effect(
    "only a staging push or a Release bump asks to reuse the unit tests' pass",
    () =>
      Effect.gen(function* () {
        const { jobs } = yield* ciWorkflow
        const asking = Object.keys(jobs).filter((job) =>
          jobs[job]?.steps?.some((step) => runs(step, /judge-suite-reuse/))
        )
        assert.deepStrictEqual(asking, ["reuse"])
        const { reuse } = jobs
        for (const event of askers)
          assert.strictEqual(asks(reuse?.if, event), "true")
        for (const event of [...others, pullRequest(7, true, "staging", 3, 3)])
          assert.strictEqual(asks(reuse?.if, event), "false")
        const steps = reuse?.steps ?? []
        // No step turns the job red, so a break runs the tests.
        for (const step of steps) assert.isTrue(step["continue-on-error"])
        const judge = steps.find((step) => runs(step, /judge-suite-reuse/))
        assert.strictEqual(judge?.run, judgeCall("unit-tests"))
        assert.deepStrictEqual(reuse?.outputs, {
          reused: `\${{ steps.${judge?.id}.outputs.reused }}`,
        })
      })
  )

  it.effect("the unit tests run unless a reuse was judged", () =>
    Effect.gen(function* () {
      const { tests } = (yield* ciWorkflow).jobs
      assert.deepStrictEqual(tests?.needs, ["reuse"])
      // Without a status function a skipped or failed reuse job would skip them.
      const condition = tests?.if ?? ""
      assert.match(condition, /^!cancelled\(\) && /)
      const cases = [
        [pullRequest(7), ciEnded("skipped", undefined), "true"],
        [pullRequest(7, true), ciEnded("skipped", undefined), "false"],
        [pushTo("main"), ciEnded("skipped", undefined), "true"],
        [pushTo("staging"), ciEnded("success", "true"), "false"],
        [pushTo("staging"), ciEnded("success", undefined), "true"],
        [pushTo("staging"), ciEnded("failure", "true"), "true"],
        [bump, ciEnded("cancelled", undefined), "true"],
      ] as const
      assert.deepStrictEqual(
        cases.map(([github, needs]) =>
          expand(`\${{ ${condition.replace("!cancelled()", "true")} }}`, {
            github,
            needs,
          })
        ),
        cases.map(([, , expected]) => expected)
      )
    })
  )

  it.effect(
    "the required unit-tests job always runs, and passes only on passing tests or a judged reuse",
    () =>
      Effect.gen(function* () {
        const { "unit-tests": required } = (yield* ciWorkflow).jobs
        assert.match(required?.if ?? "", /^always\(\) && /)
        assert.deepStrictEqual(required?.needs, ["reuse", "tests"])
        const [step] = required?.steps ?? []
        const cases = [
          [ciEnded("skipped", undefined), "success", "pass"],
          [ciEnded("skipped", undefined), "failure", "fail"],
          [ciEnded("skipped", undefined), "cancelled", "fail"],
          [ciEnded("skipped", undefined), "skipped", "fail"],
          [ciEnded("success", "true"), "skipped", "pass"],
          [ciEnded("success", "true"), "failure", "fail"],
          [ciEnded("success", undefined), "success", "pass"],
          [ciEnded("success", undefined), "skipped", "fail"],
          [ciEnded("failure", undefined), "success", "pass"],
          [ciEnded("failure", "true"), "skipped", "fail"],
          [ciEnded("cancelled", "true"), "skipped", "fail"],
        ] as const
        assert.deepStrictEqual(
          yield* Effect.forEach(cases, ([needs, tests]) =>
            summary(step, { ...needs, tests: { result: tests } })
          ),
          cases.map(([, , expected]) => expected)
        )
      })
  )

  // A part left out would pass unseen, and a staging merge that reused its pass
  // fills turbo's cache with the parts a PR then replays.
  it.effect(
    "the unit tests' jobs run every part of the dashboard suite, and one every other package",
    () =>
      Effect.gen(function* () {
        const { tests } = (yield* ciWorkflow).jobs
        const matrix = tests?.strategy?.matrix.include ?? []
        assert.isAbove(matrix.length, 0, "found the matrix")
        assert.deepStrictEqual(missingShards(matrix), [])
        assert.deepStrictEqual(
          matrix.flatMap(({ packages }) =>
            packages === "dashboard" ? [] : [packages]
          ),
          ["*"]
        )
        const step = tests?.steps?.find((one) => runs(one, /check:test/))
        assert.strictEqual(
          step?.run,
          'vp run check:test --concurrency=1 --filter="$PACKAGES"'
        )
        assert.deepStrictEqual(step?.env, {
          PACKAGES: "${{ matrix.packages }}",
          TEST_SHARD: "${{ matrix.index }}/${{ matrix.total }}",
        })

        const { fill } = (yield* Effect.flatMap(workflowsDir, (dir) =>
          readWorkflow(`${dir}/unit-tests-cache.yml`)
        )).jobs
        const run =
          fill?.steps?.find((one) => runs(one, /check:test/))?.run ?? ""
        const [, indexes, total] =
          /for index in ([\d ]+); do\s+TEST_SHARD="\$index\/(\d+)" vp run check:test --concurrency=1\s/.exec(
            run
          ) ?? []
        assert.deepStrictEqual(
          indexes?.split(" ").map((index) => `${index}/${total}`),
          matrix.map((row) => `${row.index}/${row.total}`)
        )
      })
  )

  // The jobs API shows how a step ended and none of its outputs, so the record
  // is a step that runs only when the files are the head's.
  it.effect.each([
    ["ci.yml", ciWorkflow, "unit-tests"],
    ["e2e.yml", e2eWorkflow, "changes"],
  ] as const)(
    "a PR's %s run records whether it tests its head's own files",
    ([, workflow, name]) =>
      Effect.gen(function* () {
        const job = (yield* workflow).jobs[name]
        assert.propertyVal(job?.permissions, "contents", "read")
        const steps = job?.steps ?? []
        const record = steps.findIndex((step) => step.name === testedHead)
        const compare = steps[record - 1]
        assert.isDefined(compare?.id)
        // It breaks or hangs without touching the PR's result.
        assert.isTrue(compare?.["continue-on-error"])
        assert.strictEqual(compare?.["timeout-minutes"], 1)
        assert.strictEqual(asks(compare?.if, pullRequest(7)), "true")
        assert.strictEqual(asks(compare?.if, pushTo("staging")), "false")
        const records = (outputs: Readonly<Record<string, string>>) =>
          expand(`\${{ ${steps[record]?.if} }}`, {
            steps: { [compare?.id ?? ""]: { outputs } },
          })
        assert.strictEqual(records({}), "false")

        const compared = Effect.fnUntraced(function* (
          trees: Readonly<Record<string, string>>
        ) {
          const run = compileFunction(
            `return (async () => {${String(compare?.with?.["script"])}})()`,
            ["github", "context"]
          )
          const answer = yield* Effect.promise(() =>
            run(
              {
                rest: {
                  git: {
                    getCommit: ({ commit_sha }: { commit_sha: string }) => ({
                      data: { tree: { sha: trees[commit_sha] } },
                    }),
                  },
                },
              },
              {
                sha: "c0ffee",
                repo: {},
                payload: { pull_request: { head: { sha: "4ead" } } },
              }
            )
          )
          return records({ result: String(answer) })
        })
        assert.strictEqual(
          yield* compared({ c0ffee: "7ree", "4ead": "7ree" }),
          "true"
        )
        assert.strictEqual(
          yield* compared({ c0ffee: "7ree", "4ead": "07e4" }),
          "false"
        )
      })
  )

  // The jobs API names each job of a matrix, and says by those names whether a
  // PR's tests ran.
  it.effect("the suites' jobs go by the names the reuse reads", () =>
    Effect.gen(function* () {
      for (const [{ shards }, job] of [
        [unitTests, (yield* ciWorkflow).jobs["tests"]],
        [e2eSuite, (yield* e2eWorkflow).jobs["suite"]],
      ] as const) {
        const matrix = job?.strategy?.matrix.include ?? []
        assert.isAbove(matrix.length, 0, "found the matrix")
        for (const row of matrix)
          assert.strictEqual(
            shards.exec(expand(job?.name ?? "", { matrix: row }))?.[2],
            String(row.total)
          )
        // A skipped one's name, which GitHub shows unevaluated.
        assert.notMatch(job?.name ?? "", shards)
      }
    })
  )

  // It fills the cache after a reuse, a Release bump's merge included.
  it.effect(
    "unit-tests-cache.yml asks what ci.yml asks of a staging push",
    () =>
      Effect.gen(function* () {
        const { on, jobs } = yield* Effect.flatMap(workflowsDir, (dir) =>
          readWorkflow(`${dir}/unit-tests-cache.yml`)
        )
        assert.deepStrictEqual(on, { push: { branches: ["staging"] } })
        const steps = jobs["fill"]?.steps ?? []
        assert.include(
          steps.map(({ run }) => run),
          judgeCall("unit-tests")
        )
        assert.strictEqual(
          steps.find(({ uses }) => uses?.startsWith("actions/checkout@"))
            ?.with?.["fetch-depth"],
          2
        )
      })
  )

  it.effect("a Release bump's checks outlast waiting for its base", () =>
    Effect.gen(function* () {
      const wait = Duration.toMinutes(longestWait)
      // The suites are jobs of their own, with limits of their own.
      for (const { jobs } of [yield* ciWorkflow, yield* e2eWorkflow]) {
        const asked = jobs["reuse"]?.steps?.find((step) =>
          runs(step, /judge-suite-reuse/)
        )
        // 5 minutes for the polls' own time and a call's retries.
        assert.isAtLeast(minutes(asked, bump), wait + 5)
        assert.strictEqual(minutes(asked, pushTo("staging")), 2)
      }
    })
  )

  // A PR's changes job, the e2e-evidence gate and a staging push's reuse each
  // decide by it; the first two check out no code to import it from.
  it.effect("app code is one pattern wherever e2e is decided", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* workflowsDir
      for (const file of ["e2e.yml", "e2e-evidence.yml"]) {
        const text = yield* fs.readFileString(`${dir}/${file}`)
        assert.deepStrictEqual(
          [...text.matchAll(/const app = (.+)$/gm)].map(([, value]) => value),
          [String(appCode)],
          file
        )
      }
    })
  )

  it.effect("ci.yml's reuse job can read what it judges by", () =>
    Effect.gen(function* () {
      const job = (yield* ciWorkflow).jobs["reuse"]
      assert.deepStrictEqual(job?.permissions, {
        actions: "read",
        contents: "read",
      })
      // At the default depth of 1, git shows a merge no parents.
      const checkout = job?.steps?.find((step) =>
        step.uses?.startsWith("actions/checkout@")
      )
      assert.strictEqual(checkout?.with?.["fetch-depth"], 2)
    })
  )

  it.effect(
    "a Release tag's wait outlasts a full run of CI and of e2e, and its job outlasts the wait",
    () =>
      Effect.gen(function* () {
        // The tagged commit's push, which waits for no other run.
        const push = pushTo("staging")
        const { jobs } = yield* e2eWorkflow
        const limit = (job: (typeof jobs)[string] | undefined) =>
          minutes(job, push)
        const wait = Duration.toMinutes(longestWait)
        const before = Math.max(limit(jobs["changes"]), limit(jobs["reuse"]))
        // 5 minutes for a runner to pick each job up.
        assert.isAtLeast(
          wait,
          before + limit(jobs["suite"]) + limit(jobs["e2e"]) + 5
        )
        const ci = (yield* ciWorkflow).jobs
        assert.isAtLeast(
          wait,
          limit(ci["reuse"]) + limit(ci["tests"]) + limit(ci["unit-tests"]) + 5
        )
        // A Release waits as long again for Production's builds. And 5 for the
        // setup before the waits and the retries during them.
        assert.isAtLeast(
          limit((yield* releaseWorkflow).jobs["release"]),
          2 * wait + 5
        )
      })
  )

  it.effect("a tag waiting for its checks cancels no other tag's Release", () =>
    Effect.gen(function* () {
      const { concurrency } = yield* releaseWorkflow
      assert.include(
        concurrency?.group,
        "github.event.release.tag_name || github.ref_name"
      )
    })
  )

  it.effect(
    "a published Release's run ends on Production's builds, once main has moved",
    () =>
      Effect.gen(function* () {
        const { permissions, jobs } = yield* releaseWorkflow
        const steps = jobs["release"]?.steps ?? []
        const moves = steps.findIndex((step) =>
          runs(step, /origin "\$sha:refs\/heads\/main"/)
        )
        const waits = steps.findIndex((step) =>
          runs(step, /await-production-builds/)
        )
        assert.isAtLeast(moves, 0, "found the step that moves main")
        assert.isAbove(waits, moves)
        assert.strictEqual(steps[waits]?.if, steps[moves]?.if)
        assert.match(steps[waits]?.run ?? "", /"\$PUBLISHED_AT"$/)
        assert.propertyVal(
          steps[waits]?.env,
          "PUBLISHED_AT",
          "${{ github.event.release.published_at }}"
        )
        assert.isUndefined(steps[waits]?.["continue-on-error"])
        assert.propertyVal(permissions, "checks", "read")
      })
  )

  it.effect("a Release run deletes only what a step refused", () =>
    Effect.gen(function* () {
      const steps = [...jobSteps(yield* releaseWorkflow).values()].flat()
      const deletes = steps.filter((step) => runs(step, /delete "\$TAG"/))
      assert.deepStrictEqual(
        deletes.map((step) => step.if),
        ["failure() && env.REFUSED == 'true'"]
      )
      const refusals = steps.filter((step) => runs(step, /exit 1/))
      assert.isAbove(refusals.length, 0, "found a step that refuses")
      for (const { run = "" } of refusals)
        assert.match(run, /REFUSED=true >> "\$GITHUB_ENV"\s+exit 1/)
      const judge = steps.find((step) => runs(step, /judge-release-tag/))
      assert.include(judge?.run, '"$GITHUB_ENV"')
    })
  )

  // Playwright's --reporter replaces the config's reporters.
  it.effect("no run of the suite passes --reporter", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const evidence = yield* fs.readFileString(
        path.join(import.meta.dirname, "e2e-evidence.mts")
      )
      assert.notMatch(evidence, /"--reporter/)
      for (const steps of jobSteps(yield* e2eWorkflow).values())
        for (const step of steps) assert.notMatch(step.run ?? "", /--reporter/)
    })
  )

  it.effect(
    "only e2e.yml's suite job runs test:e2e, on the free runner, by project",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const dir = yield* workflowsDir
        const files = yield* fs.readDirectory(dir)
        const e2e: Array<string> = []
        for (const file of files.filter((name) => name.endsWith(".yml"))) {
          for (const [job, steps] of jobSteps(
            yield* readWorkflow(`${dir}/${file}`)
          )) {
            if (steps.some((step) => runs(step, /\btest:e2e\b/)))
              e2e.push(`${file} ${job}`)
          }
        }
        assert.deepStrictEqual(e2e, ["e2e.yml suite"])
        const { suite } = (yield* e2eWorkflow).jobs
        // A larger runner bills by the minute even on a public repo.
        assert.strictEqual(suite?.["runs-on"], "ubuntu-latest")
        const step = suite?.steps?.find((one) => runs(one, /\btest:e2e\b/))
        assert.include(step?.run, "--forbid-only")
        assert.strictEqual(
          step?.env?.["E2E_PROJECTS"],
          "${{ matrix.projects }}"
        )
      })
  )

  it.effect(
    "e2e.yml's matrix runs every Playwright project but the setups and the repaint bench",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const config = yield* fs.readFileString(
          path.resolve(import.meta.dirname, "../apps/e2e/playwright.config.ts")
        )
        // chromium-video exists only on an evidence run, which CI never is.
        // The repaint bench's bar is the dev machine's CPU (e2e.yml says why).
        const projects = [...config.matchAll(/^\s*name: "([\w-]+)",$/gm)]
          .map(([, name]) => name as string)
          .filter(
            (name) =>
              !isSetup(name) &&
              !["chromium-video", "repaint-bench"].includes(name)
          )
        assert.isAbove(projects.length, 0, "found the config's projects")
        const matrix = (yield* e2eWorkflow).jobs.suite?.strategy?.matrix.include
        assert.deepStrictEqual(
          [
            ...new Set(
              matrix?.flatMap((row) => row.projects?.split(",") ?? [])
            ),
          ].sort(),
          projects.sort()
        )
        assert.deepStrictEqual(missingShards(matrix ?? []), [])
      })
  )

  it.effect(
    "a draft's skipped CI job never carries a required check's name",
    () =>
      Effect.gen(function* () {
        const { jobs } = yield* ciWorkflow
        // Every job but those that feed the required unit-tests.
        const names = Object.keys(jobs).filter(
          (job) => !jobs["unit-tests"]?.needs?.includes(job)
        )
        assert.deepStrictEqual(names, ["static", "unit-tests", "fallow"])
        assert.deepStrictEqual(
          names.map((job) => jobs[job]?.name),
          names.map(nameOffDrafts)
        )
      })
  )

  it.effect("a Sync PR's head gets e2e from main's push", () =>
    Effect.gen(function* () {
      const { on } = yield* e2eWorkflow
      assert.deepPropertyVal(on, "push", { branches: ["main", "staging"] })
    })
  )

  it.effect(
    "no push to staging cancels another's e2e run, while main's and a PR's newest does",
    () =>
      Effect.gen(function* () {
        const { concurrency } = yield* e2eWorkflow
        const group = (github: unknown) =>
          expand(concurrency?.group ?? "", { github })
        assert.notStrictEqual(
          group(pushTo("staging", "aaaa")),
          group(pushTo("staging", "bbbb"))
        )
        assert.strictEqual(
          group(pushTo("main", "aaaa")),
          group(pushTo("main", "bbbb"))
        )
        assert.strictEqual(group(pullRequest(7)), "e2e-7")
        assert.notStrictEqual(group(pullRequest(7)), group(pullRequest(8)))
      })
  )

  // Decision: a staging commit or a Release bump reuses an earlier pass
  // (docs/adr/0028-a-staging-commit-or-a-release-bump-reuses-an-earlier-pass.md)
  it.effect("only a staging push or a Release bump asks for an e2e pass", () =>
    Effect.gen(function* () {
      const { reuse } = (yield* e2eWorkflow).jobs
      for (const event of askers)
        assert.strictEqual(asks(reuse?.if, event), "true")
      for (const event of [
        ...others,
        pullRequest(7, true),
        // A draft bump, whose suite doesn't run either.
        pullRequest(7, true, "staging", bumped, bumped),
      ])
        assert.strictEqual(asks(reuse?.if, event), "false")
    })
  )

  it.effect("e2e.yml's reuse job can read what it judges by", () =>
    Effect.gen(function* () {
      const { reuse } = (yield* e2eWorkflow).jobs
      assert.deepStrictEqual(reuse?.permissions, {
        actions: "read",
        contents: "read",
      })
      const steps = reuse?.steps ?? []
      const checkout = steps.find((step) =>
        step.uses?.startsWith("actions/checkout@")
      )
      // At the default depth of 1, git shows a merge no parents.
      assert.strictEqual(checkout?.with?.["fetch-depth"], 2)
      const judge = steps.find((step) => runs(step, /judge-suite-reuse/))
      assert.strictEqual(judge?.run, judgeCall("e2e"))
      assert.deepStrictEqual(reuse?.outputs, {
        reused: `\${{ steps.${judge?.id}.outputs.reused }}`,
      })
      // A Release tag waits for the whole run, so a step that breaks must not
      // turn red a run whose suite passed.
      for (const step of steps) assert.isTrue(step["continue-on-error"])
    })
  )

  // A job stopped at its own limit is cancelled whatever its steps carry, and
  // turns the run red. A step stopped at its limit is one that broke.
  it.effect.each([
    ["ci.yml", ciWorkflow],
    ["e2e.yml", e2eWorkflow],
  ] as const)("%s's reuse job ends before its own limit", ([, workflow]) =>
    Effect.gen(function* () {
      const { reuse } = (yield* workflow).jobs
      for (const event of askers) {
        // An action's cleanup after the job has its step's limit again.
        const steps = (reuse?.steps ?? []).map(
          (step) => minutes(step, event) * (step.uses === undefined ? 1 : 2)
        )
        // 1 for the runner's own setup.
        assert.isAtMost(
          steps.reduce((sum, limit) => sum + limit, 1),
          minutes(reuse, event)
        )
      }
    })
  )

  it.effect(
    "the suite runs unless the PR has no app code or a reuse was judged",
    () =>
      Effect.gen(function* () {
        const { suite } = (yield* e2eWorkflow).jobs
        assert.deepStrictEqual(suite?.needs, ["changes", "reuse"])
        // Without a status function a skipped or failed reuse job would skip
        // the suite.
        const condition = suite?.if ?? ""
        assert.match(condition, /^!cancelled\(\) && /)
        const cases = [
          // An ordinary PR, or a push to main.
          [ended("success", "true", "skipped", undefined), "true"],
          [ended("success", "false", "skipped", undefined), "false"],
          [ended("failure", undefined, "skipped", undefined), "false"],
          // A draft.
          [ended("skipped", undefined, "skipped", undefined), "false"],
          // A push to staging, or a Release bump.
          [ended("success", "true", "success", "true"), "false"],
          [ended("success", "true", "success", undefined), "true"],
          [ended("success", "true", "failure", undefined), "true"],
          [ended("success", "true", "failure", "true"), "true"],
          [ended("success", "true", "cancelled", undefined), "true"],
        ] as const
        assert.deepStrictEqual(
          cases.map(([needs]) =>
            expand(`\${{ ${condition.replace("!cancelled()", "true")} }}`, {
              needs,
            })
          ),
          cases.map(([, expected]) => expected)
        )
      })
  )

  it.effect(
    "the required e2e job always runs and waits on every other job",
    () =>
      Effect.gen(function* () {
        const { jobs } = yield* e2eWorkflow
        const { e2e } = jobs
        assert.strictEqual(e2e?.name, nameOffDrafts("e2e"))
        assert.match(e2e?.if ?? "", /^always\(\) && /)
        assert.deepStrictEqual(
          [e2e?.needs ?? []].flat().sort(),
          Object.keys(jobs)
            .filter((job) => job !== "e2e")
            .sort()
        )
      })
  )

  it.effect(
    "the e2e job passes with no app code, every suite job green or a judged reuse, and fails otherwise",
    () =>
      Effect.gen(function* () {
        const [step] = (yield* e2eWorkflow).jobs.e2e?.steps ?? []
        const verdict = (needs: ReturnType<typeof ended>, suite: string) =>
          summary(step, { ...needs, suite: { result: suite, outputs: {} } })
        const app = ended("success", "true", "skipped", undefined)
        const reused = ended("success", "true", "success", "true")
        const refused = ended("success", "true", "success", undefined)
        const cases = [
          // When the changes job finds no app code, the suite jobs skip.
          [ended("success", "false", "skipped", undefined), "skipped", "pass"],
          [app, "success", "pass"],
          [app, "failure", "fail"],
          [app, "cancelled", "fail"],
          [app, "skipped", "fail"],
          [
            ended("failure", undefined, "skipped", undefined),
            "skipped",
            "fail",
          ],
          [
            ended("cancelled", undefined, "skipped", undefined),
            "skipped",
            "fail",
          ],
          [reused, "skipped", "pass"],
          [reused, "failure", "fail"],
          [reused, "cancelled", "fail"],
          [refused, "success", "pass"],
          [refused, "failure", "fail"],
          [refused, "skipped", "fail"],
          // The reuse job broke, before or after its answer.
          [ended("success", "true", "failure", undefined), "success", "pass"],
          [ended("success", "true", "failure", undefined), "skipped", "fail"],
          [ended("success", "true", "failure", "true"), "skipped", "fail"],
          [ended("success", "true", "cancelled", "true"), "skipped", "fail"],
          [ended("failure", undefined, "success", "true"), "skipped", "fail"],
        ] as const
        assert.deepStrictEqual(
          yield* Effect.forEach(cases, ([needs, suite]) =>
            verdict(needs, suite)
          ),
          cases.map(([, , expected]) => expected)
        )
      })
  )

  it.effect(
    "each job that calls vp or pnpm sets up vp first, by setup-vp pinned to a commit",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const dir = yield* workflowsDir
        const files = yield* fs.readDirectory(dir)
        let checked = 0
        const missing: Array<string> = []
        for (const file of files.filter((name) => name.endsWith(".yml"))) {
          for (const [job, steps] of jobSteps(
            yield* readWorkflow(`${dir}/${file}`)
          )) {
            const calls = steps.findIndex((step) =>
              runs(step, /^\s*(?:vp|pnpm)\s/m)
            )
            if (calls === -1) continue
            checked++
            const setup = steps.findIndex((step) =>
              /^voidzero-dev\/setup-vp@[0-9a-f]{40}$/.test(step.uses ?? "")
            )
            const pnpmSetup = steps.some((step) =>
              /^(?:pnpm\/action-setup|actions\/setup-node)@/.test(
                step.uses ?? ""
              )
            )
            if (setup === -1 || setup > calls || pnpmSetup)
              missing.push(`${file} ${job}`)
          }
        }
        assert.isAbove(checked, 0, "found a job calling vp")
        assert.deepStrictEqual(missing, [])
      })
  )
})
