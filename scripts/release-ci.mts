// Whether CI and e2e passed on a Release tag's commit, for
// .github/workflows/release.yml. A push to staging gets both after the merge,
// and a red or cancelled CI run once reached Production (v0.7.46, v0.7.49).
// Decision: a Release tag's commit passed CI and e2e on staging
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
import { Duration, Effect, FileSystem, Schedule, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"

const Run = Schema.Struct({
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.String,
})
type Run = typeof Run.Type

const Runs = Schema.fromJsonString(
  Schema.Struct({ workflow_runs: Schema.Array(Run) })
)

const poll = Duration.seconds(15)
// GitHub lists a push's run within seconds, so a commit with none by then was
// never a staging push: its checks ran on the merge that brought it, not on it.
const pollsForAny = 8
// CI's longest job is stopped at 15 minutes (ci.yml), and e2e's three in turn
// at 22 (e2e.yml: reuse, suite, e2e). The rest is for queueing.
export const longestWait = Duration.minutes(30)
const pollsForEnd = Duration.toMillis(longestWait) / Duration.toMillis(poll)

const refuse = (sha: string, reason: string) =>
  Effect.fail(
    new CheckFailed({ summary: `Refusing ${sha}: ${reason}`, findings: [] })
  )

// `latest` reads the commit's newest run of the workflow `check` names, or
// undefined before there is one.
export const awaitRun = Effect.fn("awaitRun")(function* <E, R>(
  check: string,
  sha: string,
  latest: Effect.Effect<Run | undefined, E, R>
) {
  for (let polls = 0; polls < pollsForEnd; polls++) {
    const run = yield* latest
    if (run?.status === "completed") {
      if (run.conclusion === "success") return
      return yield* refuse(
        sha,
        `its ${check} run on staging ended ${run.conclusion}. Rerun it until it passes, or tag a commit whose run did: ${run.html_url}`
      )
    }
    if (run === undefined && polls >= pollsForAny)
      return yield* refuse(
        sha,
        `${check} never ran on it as a push to staging. Tag a commit that was staging's head.`
      )
    yield* Effect.sleep(poll)
  }
  return yield* refuse(
    sha,
    `its ${check} run on staging hasn't ended. Tag it later.`
  )
})

// release.yml deletes the tag or Release only of a run that set REFUSED, so a
// refusal does and a command that broke doesn't.
// Decision: a Release run that broke before its verdict deletes nothing
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
export const markRefusal = Effect.fn("markRefusal")(function* <A, E, R>(
  judging: Effect.Effect<A, E | CheckFailed, R>,
  envFile: string
) {
  return yield* Effect.tapError(judging, (error) =>
    Effect.gen(function* () {
      if (!(error instanceof CheckFailed)) return
      const fs = yield* FileSystem.FileSystem
      yield* fs.writeFileString(envFile, "REFUSED=true\n", { flag: "a" })
    })
  )
})

// Waits for both at once, and refuses at the first that ends without passing.
// A rerun keeps its run, so the newest run carries the last attempt's result.
export const awaitStagingRuns = Effect.fn("awaitStagingRuns")(function* (
  root: string,
  sha: string
) {
  const latest = (workflow: string) =>
    stdoutOf(
      "gh",
      [
        "api",
        `repos/{owner}/{repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=staging&event=push&per_page=1`,
      ],
      { cwd: root }
    ).pipe(
      Effect.flatMap(Schema.decodeEffect(Runs)),
      Effect.map(({ workflow_runs: [run] }) => run),
      Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 })
    )
  yield* Effect.all(
    [
      awaitRun("CI", sha, latest("ci.yml")),
      awaitRun("e2e", sha, latest("e2e.yml")),
    ],
    { concurrency: "unbounded", discard: true }
  )
})
