// Whether Workers Builds deployed a Release to Production, for
// .github/workflows/release.yml. Moving main only starts the two builds: each
// release session polled them by hand or didn't look, and v0.7.79's dashboard
// build failed a minute after its Release run went green.
// Decision: a Release run ends when Production runs it, or says which app doesn't
// (docs/adr/0007-production-is-reached-by-a-release-that-fast-forwards-main.md)
import { Console, Duration, Effect, Schedule, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"
import { awaitEnd, Run } from "./lib/staging-run.mts"

const apps = ["web", "dashboard"] as const

// They start within 2 minutes of the push, unless other branches' builds queue
// ahead. None starts when the connection's watch paths miss the change.
const startsWithin = Duration.minutes(10)

const Builds = Schema.fromJsonString(
  Schema.Struct({
    check_runs: Schema.Array(
      Schema.Struct({ ...Run.fields, started_at: Schema.String })
    ),
  })
)

// Staging built the same commit under the same check names, so only a build
// that started after the Release was published is Production's. A retried build
// is a check run of its own.
const newestBuild = Effect.fn("newestBuild")(function* (
  root: string,
  app: (typeof apps)[number],
  sha: string,
  published: string
) {
  const name = encodeURIComponent(`Workers Builds: kumora-${app}-builds`)
  return yield* stdoutOf(
    "gh",
    [
      "api",
      `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=${name}&filter=all&per_page=100`,
    ],
    { cwd: root }
  ).pipe(
    Effect.flatMap(Schema.decodeEffect(Builds)),
    // GitHub writes every time in UTC and to the second, so they sort as text.
    Effect.map(({ check_runs }) =>
      check_runs
        .filter(({ started_at }) => started_at > published)
        .reduce<(typeof check_runs)[number] | undefined>(
          (newest, build) =>
            newest === undefined || build.started_at > newest.started_at
              ? build
              : newest,
          undefined
        )
    ),
    Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 })
  )
})

export const awaitProductionBuilds = Effect.fn("awaitProductionBuilds")(
  function* (root: string, sha: string, published: string) {
    const faults = yield* Effect.forEach(
      apps,
      (app) =>
        Effect.map(
          awaitEnd(newestBuild(root, app, sha, published), startsWithin),
          (build) => {
            if (build === undefined) return [`${app}: no build started`]
            if (build.conclusion === "success") return []
            const state = build.conclusion ?? `still ${build.status}`
            return [`${app}: ${state} (${build.html_url})`]
          }
        ),
      { concurrency: "unbounded" }
    )
    if (faults.flat().length > 0)
      return yield* new CheckFailed({
        summary: `main is at ${sha}, but Production runs an older version of each app below. Retry its build from Cloudflare, then rerun this run:`,
        findings: faults.flat(),
      })
    yield* Console.log(`Production runs ${sha}: both apps' builds passed.`)
  }
)
