// Whether a staging commit may take a suite's earlier pass instead of running
// the suite again: its PR head's, or for e2e the previous staging commit's.
// Anything unknown runs it.
// Decision: a staging commit reuses a pass on the same files
// (docs/adr/0028-a-staging-commit-reuses-a-pass-on-the-same-files.md)
import { Effect, Schedule, Schema } from "effect"

import { stdoutOf } from "./lib/command.mts"
import { changedFiles, mergeParents } from "./lib/merge.mts"

interface Suite {
  readonly workflow: string
  // The job that carries the suite's result on a commit.
  readonly job: string
  // Names the jobs that run the suite, with their project and shard count,
  // when a PR can turn `job` green without them.
  readonly shards?: RegExp
  // The files that can change the suite's result. Without it, any file can.
  readonly sees?: ReadonlyArray<RegExp>
}

// The rule of e2e.yml's changes job and the e2e-evidence gate, which
// workflow-deps.repo.test.mts holds equal to this one.
export const appCode = /^(apps\/(web|dashboard|extension|e2e)|packages)\//

export const unitTests: Suite = { workflow: "ci.yml", job: "unit-tests" }

export const e2e: Suite = {
  workflow: "e2e.yml",
  job: "e2e",
  // e2e.yml's suite job. GitHub shows a skipped one's name unevaluated.
  shards: /^e2e \((.+) \d+\/(\d+)\)$/,
  sees: [
    appCode,
    /^(pnpm-lock\.yaml|pnpm-workspace\.yaml|\.bun-version|package\.json|turbo\.json)$/,
    /^\.github\/workflows\/e2e\.yml$/,
  ],
}

const Job = Schema.Struct({
  name: Schema.String,
  // Null until the job ends.
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.String,
})
type Run = ReadonlyArray<typeof Job.Type>

const Jobs = Schema.fromJsonString(Schema.Struct({ jobs: Schema.Array(Job) }))

const Runs = Schema.fromJsonString(
  Schema.Struct({
    workflow_runs: Schema.Array(Schema.Struct({ id: Schema.Number })),
  })
)

// A PR's merge into staging, against each of its parents.
interface Merge {
  // The PR's head, and the files the merge holds differently.
  readonly head: string
  readonly changed: ReadonlyArray<string>
  // The previous staging commit, and the files the merge holds differently.
  readonly before: string
  readonly moved: ReadonlyArray<string>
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

// Goes by the newest of `runs` that isn't a draft's, whose jobs all skip.
const judgeRuns = Effect.fnUntraced(function* (
  { job: result, shards }: Suite,
  runs: ReadonlyArray<Run>,
  on: string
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
  const broken = shards && (yield* brokenShard(run, shards))
  return broken === undefined
    ? yield* verdict(true, `the ${result} pass of ${on}: ${job.html_url}`)
    : yield* verdict(
        false,
        `${result} on ${on} is green, but ${broken}: ${job.html_url}`
      )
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
  const { head, changed, before, moved } = merge
  const ofHead =
    changed.length > 0
      ? yield* verdict(
          false,
          `${changed.length} files differ from the PR's head ${head}, such as ${changed[0]}.`
        )
      : yield* judgeRuns(
          suite,
          yield* runsOn(head, "pull_request"),
          `the PR's head ${head}`
        )
  if (ofHead.reuse)
    return yield* verdict(
      true,
      `The files are the same, so reusing ${ofHead.why}`
    )
  const { sees } = suite
  if (sees === undefined)
    return yield* verdict(false, `Running the suite: ${ofHead.why}`)
  const seen = moved.filter((file) =>
    sees.some((pattern) => pattern.test(file))
  )
  // A staging push's own result stands for its suite however it came by it: a
  // reused one goes back to a run on files the suite can't tell from these.
  const ofBefore =
    seen.length > 0
      ? yield* verdict(
          false,
          `${seen.length} files the suite can see changed since staging's ${before}, such as ${seen[0]}.`
        )
      : yield* judgeRuns(
          { workflow: suite.workflow, job: suite.job },
          yield* runsOn(before, "push"),
          `staging's ${before}`
        )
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

const read = Effect.fn("read")(function* (root: string, path: string) {
  return yield* stdoutOf("gh", ["api", `repos/{owner}/{repo}/${path}`], {
    cwd: root,
  }).pipe(Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 }))
})

// GitHub lists runs newest first, and a rerun's jobs by their last attempt.
const listRuns = Effect.fn("listRuns")(function* (
  root: string,
  suite: Suite,
  sha: string,
  event: Event
) {
  const { workflow_runs: runs } = yield* Effect.flatMap(
    read(
      root,
      `actions/workflows/${suite.workflow}/runs?head_sha=${sha}&event=${event}&${event === "push" ? "branch=staging&" : ""}per_page=100`
    ),
    Schema.decodeEffect(Runs)
  )
  return yield* Effect.forEach(runs, ({ id }) =>
    read(root, `actions/runs/${id}/jobs?per_page=100`).pipe(
      Effect.flatMap(Schema.decodeEffect(Jobs)),
      Effect.map(({ jobs }) => jobs)
    )
  )
})

const mergeAt = Effect.fn("mergeAt")(function* (root: string, sha: string) {
  const parents = yield* mergeParents(root, sha)
  if (parents === undefined) return undefined
  const { before, head } = parents
  return {
    head,
    changed: yield* changedFiles(root, head, sha),
    before,
    moved: yield* changedFiles(root, before, sha),
  }
})

// `judgeReuse` on a commit of this repo. A lookup that fails runs the suite.
export const suiteReuse = Effect.fn("suiteReuse")(function* (
  root: string,
  suite: Suite,
  sha: string
) {
  return yield* mergeAt(root, sha).pipe(
    Effect.flatMap((merge) =>
      judgeReuse(suite, merge, (commit, event) =>
        listRuns(root, suite, commit, event)
      )
    ),
    Effect.catch((error) =>
      verdict(false, `Running the suite: the lookup failed. ${error.message}`)
    )
  )
})
