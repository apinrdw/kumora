// Waits for the builds that take a Release to Production, once release.yml has
// moved main.
// Decision: a Release run ends when Production runs it, or says which app doesn't
// (docs/adr/0007-production-is-reached-by-a-release-that-fast-forwards-main.md)
import {
  Array as Arr,
  Console,
  DateTime,
  Duration,
  Effect,
  Order,
  Schema,
} from "effect"

import { CheckFailed } from "./lib/check.mts"
import { readRepo } from "./lib/github.mts"
import { awaitEnds, Run } from "./lib/pushed-run.mts"

// APPS in packages/deploy/src/target.ts, which names this copy: a root script
// imports from no workspace.
const apps = ["web", "dashboard"] as const

// They start within 70 seconds of the push, unless other branches' builds queue
// ahead. None starts when the connection's watch paths miss the change.
const startsWithin = Duration.minutes(10)

const Builds = Schema.Struct({
  check_runs: Schema.Array(
    Schema.Struct({
      ...Run.fields,
      started_at: Schema.NullOr(Schema.DateTimeUtcFromString),
    })
  ),
})

// The build that tells whether Production runs `sha`: one that passed, else the
// newest, since a retry is a check run of its own. An older one still in
// progress tells nothing: until 15 December 2026 Cloudflare left each build's
// first check run so for good, and gave its result in a second.
//
// No check run names its branch, so another stage's build of the commit that
// started after the Release was published counts too, and one that passed can
// hide that Production's didn't. The ADR above accepts that; a run that passes
// links each build it counted, to look it up.
const productionBuild = Effect.fn("productionBuild")(function* (
  root: string,
  app: (typeof apps)[number],
  sha: string,
  published: DateTime.Utc
) {
  // Named after the app's anchor Worker (docs/runbooks/deploy.md, step 4).
  const name = encodeURIComponent(`Workers Builds: kumora-${app}-builds`)
  const { check_runs } = yield* readRepo(
    root,
    `commits/${sha}/check-runs?check_name=${name}&filter=all&per_page=100`,
    Builds
  )
  // GitHub allows a queued one no start yet, which makes it the newest.
  const since = Arr.sortWith(
    check_runs.filter(
      ({ started_at }) =>
        started_at === null || DateTime.isGreaterThan(started_at, published)
    ),
    ({ started_at }) =>
      started_at === null ? Infinity : DateTime.toEpochMillis(started_at),
    Order.Number
  )
  return (
    since.find(({ conclusion }) => conclusion === "success") ?? since.at(-1)
  )
})

export const awaitProductionBuilds = Effect.fn("awaitProductionBuilds")(
  function* (root: string, sha: string, published: DateTime.Utc) {
    // One wait for both, since either's failed build may be retried while the
    // other's still runs.
    const builds = Arr.zipWith(
      apps,
      yield* awaitEnds(
        Effect.forEach(
          apps,
          (app) => productionBuild(root, app, sha, published),
          { concurrency: "unbounded" }
        ),
        startsWithin
      ),
      (app, build) => ({
        passed: build?.conclusion === "success",
        line:
          build === undefined
            ? `${app}: no build started`
            : `${app}: ${build.conclusion ?? `still ${build.status}`} (${build.html_url})`,
      })
    )
    const missing = builds.filter(({ passed }) => !passed)
    if (missing.length > 0)
      return yield* new CheckFailed({
        summary: `main is at ${sha}, but each app below has no passed build of it since the Release was published. What to do is in docs/runbooks/deploy.md, "Staging as the release gate":`,
        findings: missing.map(({ line }) => line),
      })
    yield* Console.log(
      [
        `Production's builds of ${sha} passed:`,
        ...builds.map(({ line }) => line),
      ].join("\n")
    )
  }
)
