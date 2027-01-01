// Whether a staging commit may take a suite's earlier pass instead of running
// the suite again: its PR head's or the previous staging commit's. Anything
// unknown runs it.
// Decision: a staging commit reuses an earlier pass
// (docs/adr/0028-a-staging-commit-reuses-an-earlier-pass.md)
import { Effect, Schema } from "effect"

import { readRepo } from "./lib/github.mts"
import { changedFiles, mergeParents } from "./lib/merge.mts"

interface Suite {
  readonly workflow: string
  // The job that carries the suite's result on a commit.
  readonly job: string
  // Names the jobs that run the suite, since a PR can turn `job` green without
  // them. Its groups are what a job is a shard of, then that one's shard count.
  readonly shards: RegExp
  // The files that can change the suite's result. Without it, any file can.
  readonly sees?: ReadonlyArray<RegExp>
}

// The rule of e2e.yml's changes job and the e2e-evidence gate, which
// workflow-deps.repo.test.mts holds equal to this one.
export const appCode = /^(apps\/(web|dashboard|extension|e2e)|packages)\//

export const unitTests: Suite = {
  workflow: "ci.yml",
  job: "unit-tests",
  // ci.yml's tests job. GitHub shows a skipped one's name unevaluated.
  shards: /^(unit-tests) \(\d+\/(\d+)\)$/,
}

export const e2e: Suite = {
  workflow: "e2e.yml",
  job: "e2e",
  // e2e.yml's suite job. GitHub shows a skipped one's name unevaluated.
  shards: /^e2e \((.+) \d+\/(\d+)\)$/,
  sees: [
    appCode,
    /^(pnpm-lock\.yaml|pnpm-workspace\.yaml|\.bun-version|\.node-version|package\.json|turbo\.json)$/,
    /^\.github\/workflows\/e2e\.yml$/,
  ],
}

// The step that a PR's run of either suite skips unless GitHub's test merge of
// the PR, which the run tests, has the same tree as the PR's head. The base may
// have held a change reverted since, or have been another branch.
// workflow-deps.repo.test.mts holds ci.yml and e2e.yml to the name.
export const testedHead = "The test merge holds the PR head's files"

// Null until the job or step ends.
const Conclusion = Schema.NullOr(Schema.String)
const Job = Schema.Struct({
  name: Schema.String,
  conclusion: Conclusion,
  html_url: Schema.String,
  steps: Schema.Array(
    Schema.Struct({ name: Schema.String, conclusion: Conclusion })
  ),
})
type Job = typeof Job.Type
type Run = ReadonlyArray<Job>

const Jobs = Schema.Struct({ jobs: Schema.Array(Job) })

const Runs = Schema.Struct({
  workflow_runs: Schema.Array(Schema.Struct({ id: Schema.Number })),
})

// A PR's merge into staging, against each of its parents.
interface Merge {
  // The PR's head, and the files that differ from it.
  readonly head: string
  readonly unlikeHead: ReadonlyArray<string>
  // The previous staging commit, and the files that differ from it.
  readonly before: string
  readonly unlikeBefore: ReadonlyArray<string>
}

type Event = "pull_request" | "push"

const verdict = Effect.fnUntraced(function* (reuse: boolean, why: string) {
  return { reuse, why }
})

// The first shard job that didn't pass or whose project lacks another shard.
const brokenShard = Effect.fnUntraced(function* (run: Run, shards: RegExp) {
  const jobs = run.flatMap(({ name, conclusion }) => {
    const [, project, total] = shards.exec(name) ?? []
    return project === undefined
      ? []
      : [{ name, conclusion, project, total: Number(total) }]
  })
  if (jobs.length === 0) return "the suite never ran"
  const broken = jobs.find(
    ({ conclusion, project, total }) =>
      conclusion !== "success" ||
      jobs.filter((job) => job.project === project).length !== total
  )
  return broken && `not every shard passed beside ${broken.name}`
})

// Why the green job of a PR's run doesn't prove that the suite passed on the
// files of the PR's head, or undefined when it does.
const unproven = Effect.fnUntraced(function* ({ shards }: Suite, run: Run) {
  if (
    !run.some(({ steps }) =>
      steps.some(
        ({ name, conclusion }) =>
          name === testedHead && conclusion === "success"
      )
    )
  )
    return "no step records that it tested the head's own files, so its base may have added other files"
  return yield* brokenShard(run, shards)
})

// Goes by the newest of `runs` that isn't a draft's, whose jobs all skip.
// `doubt` says what its green job leaves open.
const judgeRuns = Effect.fnUntraced(function* (
  result: string,
  runs: ReadonlyArray<Run>,
  on: string,
  doubt: (run: Run) => Effect.Effect<string | undefined>
) {
  const run =
    runs.find((jobs) =>
      jobs.some(({ conclusion }) => conclusion !== "skipped")
    ) ?? []
  const job = run.find(({ name }) => name === result)
  if (job === undefined)
    return yield* verdict(
      false,
      `no ${result} job on ${on}, so it never ran or hasn't ended.`
    )
  if (job.conclusion !== "success")
    return yield* verdict(
      false,
      `${result} on ${on} ${job.conclusion === null ? "hasn't ended" : `ended ${job.conclusion}`}: ${job.html_url}`
    )
  const broken = yield* doubt(run)
  return broken === undefined
    ? yield* verdict(true, `the ${result} pass of ${on}: ${job.html_url}`)
    : yield* verdict(
        false,
        `${result} on ${on} is green, but ${broken}: ${job.html_url}`
      )
})

// A staging push's own result stands for its suite however it came by it: a
// reused one goes back to a run on files the suite can't tell from these.
const judgePush = Effect.fnUntraced(function* (
  { job }: Suite,
  sha: string,
  runs: ReadonlyArray<Run>
) {
  return yield* judgeRuns(job, runs, `staging's ${sha}`, () => Effect.undefined)
})

// `runsOn` reads the jobs of each of the suite's runs on a commit, newest run
// first: a PR's own runs, or a staging push's.
export const judgeReuse = Effect.fn("judgeReuse")(function* <E, R>(
  suite: Suite,
  merge: Merge | undefined,
  runsOn: (sha: string, event: Event) => Effect.Effect<ReadonlyArray<Run>, E, R>
) {
  if (merge === undefined)
    return yield* verdict(
      false,
      "Running the suite: the commit is no merge of a PR."
    )
  const { head, unlikeHead, before, unlikeBefore } = merge
  const ofHead =
    unlikeHead.length > 0
      ? yield* verdict(
          false,
          `${unlikeHead.length} files differ from the PR's head ${head}, such as ${unlikeHead[0]}.`
        )
      : yield* judgeRuns(
          suite.job,
          yield* runsOn(head, "pull_request"),
          `the PR's head ${head}`,
          (run) => unproven(suite, run)
        )
  if (ofHead.reuse)
    return yield* verdict(
      true,
      `The files are the same, so reusing ${ofHead.why}`
    )
  const { sees } = suite
  const seen = unlikeBefore.filter(
    (file) => sees === undefined || sees.some((pattern) => pattern.test(file))
  )
  const ofBefore =
    seen.length > 0
      ? yield* verdict(
          false,
          `${seen.length} files the suite can see changed since staging's ${before}, such as ${seen[0]}.`
        )
      : yield* judgePush(suite, before, yield* runsOn(before, "push"))
  return ofBefore.reuse
    ? yield* verdict(
        true,
        `Only files the suite can't see changed, so reusing ${ofBefore.why}`
      )
    : yield* verdict(
        false,
        `Running the suite: ${ofHead.why}\nAnd ${ofBefore.why}`
      )
})

// GitHub lists runs newest first, and a rerun's jobs by their last attempt.
const listRuns = Effect.fn("listRuns")(function* (
  root: string,
  suite: Suite,
  sha: string,
  event: Event
) {
  const { workflow_runs: runs } = yield* readRepo(
    root,
    `actions/workflows/${suite.workflow}/runs?head_sha=${sha}&event=${event}&${event === "push" ? "branch=staging&" : ""}per_page=100`,
    Runs
  )
  return yield* Effect.forEach(runs, ({ id }) =>
    Effect.map(
      readRepo(root, `actions/runs/${id}/jobs?per_page=100`, Jobs),
      ({ jobs }) => jobs
    )
  )
})

const mergeAt = Effect.fn("mergeAt")(function* (root: string, sha: string) {
  const parents = yield* mergeParents(root, sha)
  if (parents === undefined) return undefined
  const { before, head } = parents
  return {
    head,
    unlikeHead: yield* changedFiles(root, head, sha),
    before,
    unlikeBefore: yield* changedFiles(root, before, sha),
  }
})

// Whether `sha`, a push to staging, may skip the suite. A lookup that fails
// runs it.
export const suiteReuse = Effect.fn("suiteReuse")(function* (
  root: string,
  suite: Suite,
  sha: string
) {
  const judging = Effect.flatMap(mergeAt(root, sha), (merge) =>
    judgeReuse(suite, merge, (commit, event) =>
      listRuns(root, suite, commit, event)
    )
  )
  return yield* Effect.catch(judging, (error) =>
    verdict(false, `Running the suite: the lookup failed. ${error.message}`)
  )
})
