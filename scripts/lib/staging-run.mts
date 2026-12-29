// Waiting for the run a push starts: a workflow's on staging, or an app's
// Production build (scripts/production-builds.mts).
import { Duration, Effect, Schedule, Schema } from "effect"

import { stdoutOf } from "./command.mts"

export const Run = Schema.Struct({
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.String,
})

const Runs = Schema.fromJsonString(
  Schema.Struct({ workflow_runs: Schema.Array(Run) })
)

const poll = Duration.seconds(15)
// GitHub lists a push's run within seconds, so a commit with none by then was
// never a staging push: its checks ran on the merge that brought it, not on it.
const listedWithin = Duration.minutes(2)
// On a staging push, three jobs in turn are stopped at 25 minutes, in ci.yml
// (reuse, tests, unit-tests) as in e2e.yml (reuse, suite, e2e). The rest is for
// queueing. workflow-deps.repo.test.mts adds them up.
export const longestWait = Duration.minutes(30)
const pollsForEnd = Duration.toMillis(longestWait) / Duration.toMillis(poll)

// A rerun keeps its run, so the newest run carries the last attempt's result.
export const newestStagingRun = Effect.fn("newestStagingRun")(function* (
  root: string,
  workflow: string,
  sha: string
) {
  return yield* stdoutOf(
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
})

// Polls `newest` until its run has completed. Gives back the run as last read:
// still under way after `longestWait`, or undefined when none was listed within
// `startsWithin`.
export const awaitEnd = Effect.fn("awaitEnd")(function* <E, R>(
  newest: Effect.Effect<typeof Run.Type | undefined, E, R>,
  startsWithin = listedWithin
) {
  const pollsForAny = Duration.toMillis(startsWithin) / Duration.toMillis(poll)
  let run = yield* newest
  for (let polls = 1; polls < pollsForEnd; polls++) {
    if (run?.status === "completed") break
    if (run === undefined && polls > pollsForAny) break
    yield* Effect.sleep(poll)
    run = yield* newest
  }
  return run
})
