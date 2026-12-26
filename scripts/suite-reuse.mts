// Whether a staging commit may take a suite's pass from its PR's head instead
// of running the suite again. Anything unknown runs it.
// Decision: a staging commit reuses a pass on the same files
// (docs/adr/0028-a-staging-commit-reuses-a-pass-on-the-same-files.md)
import { Effect, Schedule, Schema } from "effect"

import { stdoutOf } from "./lib/command.mts"
import { changedFiles, mergeParents } from "./lib/merge.mts"

interface Suite {
  readonly workflow: string
  // The job whose success proves the suite passed.
  readonly job: string
}

export const unitTests: Suite = { workflow: "ci.yml", job: "unit-tests" }

const Job = Schema.Struct({
  name: Schema.String,
  // Null until the job ends.
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.String,
})
type Job = typeof Job.Type

const Jobs = Schema.fromJsonString(Schema.Struct({ jobs: Schema.Array(Job) }))

const Runs = Schema.fromJsonString(
  Schema.Struct({
    workflow_runs: Schema.Array(Schema.Struct({ id: Schema.Number })),
  })
)

// A PR's head, and the files its merge holds differently.
interface Merge {
  readonly head: string
  readonly changed: ReadonlyArray<string>
}

const rerun = Effect.fnUntraced(function* (why: string) {
  return { reuse: false, why: `Running the suite: ${why}` }
})

// `runsOn` reads the jobs of each of the suite's PR runs on a commit, newest
// run first. A draft's run is among them, with no job of the suite's name.
export const judgeReuse = Effect.fn("judgeReuse")(function* <E, R>(
  suite: Suite,
  merge: Merge | undefined,
  runsOn: (
    sha: string
  ) => Effect.Effect<ReadonlyArray<ReadonlyArray<Job>>, E, R>
) {
  if (merge === undefined)
    return yield* rerun("the commit is no merge of a PR.")
  const { head, changed } = merge
  if (changed.length > 0)
    return yield* rerun(
      `${changed.length} files differ from the PR's head ${head}, such as ${changed[0]}.`
    )
  const job = (yield* runsOn(head))
    .flat()
    .find(({ name }) => name === suite.job)
  if (job === undefined)
    return yield* rerun(`no ${suite.job} job ran on the PR's head ${head}.`)
  if (job.conclusion !== "success")
    return yield* rerun(
      `${suite.job} on the PR's head ${head} ${job.conclusion === null ? "hasn't ended" : `ended ${job.conclusion}`}: ${job.html_url}`
    )
  return {
    reuse: true,
    why: `Reusing the ${suite.job} pass of the PR's head ${head}, whose files are the same: ${job.html_url}`,
  }
})

const read = Effect.fn("read")(function* (root: string, path: string) {
  return yield* stdoutOf("gh", ["api", `repos/{owner}/{repo}/${path}`], {
    cwd: root,
  }).pipe(Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 }))
})

// GitHub lists runs newest first, and a rerun's jobs by their last attempt.
const prRunsOn = Effect.fn("prRunsOn")(function* (
  root: string,
  suite: Suite,
  sha: string
) {
  const { workflow_runs: runs } = yield* Effect.flatMap(
    read(
      root,
      `actions/workflows/${suite.workflow}/runs?head_sha=${sha}&event=pull_request&per_page=100`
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
  const { head } = parents
  return { head, changed: yield* changedFiles(root, head, sha) }
})

// `judgeReuse` on a commit of this repo. A lookup that fails runs the suite.
export const suiteReuse = Effect.fn("suiteReuse")(function* (
  root: string,
  suite: Suite,
  sha: string
) {
  return yield* mergeAt(root, sha).pipe(
    Effect.flatMap((merge) =>
      judgeReuse(suite, merge, (head) => prRunsOn(root, suite, head))
    ),
    Effect.catch((error) => rerun(`the lookup failed. ${error.message}`))
  )
})
