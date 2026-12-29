// The run a push starts, and the wait for its end: a workflow's on staging, or
// an app's Production build (scripts/production-builds.mts).
import { Array as Arr, Duration, Effect, Schema } from "effect"

import { readRepo } from "./github.mts"

export const Run = Schema.Struct({
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.String,
})

const Runs = Schema.Struct({ workflow_runs: Schema.Array(Run) })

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
  const { workflow_runs } = yield* readRepo(
    root,
    `actions/workflows/${workflow}/runs?head_sha=${sha}&branch=staging&event=push&per_page=1`,
    Runs
  )
  return workflow_runs[0]
})

// Polls `current` until every run in it has completed. One that isn't there yet
// holds the wait up for `startsWithin` only. Gives the runs back as last read:
// still under way after `longestWait`, or undefined where none had started.
export const awaitEnds = Effect.fn("awaitEnds")(function* <E, R>(
  current: Effect.Effect<ReadonlyArray<typeof Run.Type | undefined>, E, R>,
  startsWithin = listedWithin
) {
  const pollsForAny = Duration.toMillis(startsWithin) / Duration.toMillis(poll)
  let runs = yield* current
  for (let polls = 1; polls < pollsForEnd; polls++) {
    const pending = runs.some((run) =>
      run === undefined ? polls <= pollsForAny : run.status !== "completed"
    )
    if (!pending) break
    yield* Effect.sleep(poll)
    runs = yield* current
  }
  return runs
})

export const awaitEnd = Effect.fn("awaitEnd")(function* <E, R>(
  current: Effect.Effect<typeof Run.Type | undefined, E, R>
) {
  const [run] = yield* awaitEnds(Effect.map(current, Arr.of))
  return run
})
