// Whether CI and e2e passed on a Release tag's commit, for
// .github/workflows/release.yml. A push to staging gets both after the merge,
// and a red or cancelled CI run once reached Production (v0.7.46, v0.7.49).
// Decision: a Release tag's commit passed CI and e2e on staging
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
import { Effect, FileSystem } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { awaitEnd, newestStagingRun } from "./lib/staging-run.mts"

const refuse = (sha: string, reason: string) =>
  Effect.fail(
    new CheckFailed({ summary: `Refusing ${sha}: ${reason}`, findings: [] })
  )

// `newest` reads the commit's newest run of the workflow `check` names, or
// undefined before there is one.
export const awaitRun = Effect.fn("awaitRun")(function* <E, R>(
  check: string,
  sha: string,
  newest: Parameters<typeof awaitEnd<E, R>>[0]
) {
  const run = yield* awaitEnd(newest)
  if (run === undefined)
    return yield* refuse(
      sha,
      `${check} never ran on it as a push to staging. Tag a commit that was staging's head.`
    )
  if (run.status !== "completed")
    return yield* refuse(
      sha,
      `its ${check} run on staging hasn't ended. Tag it later.`
    )
  if (run.conclusion !== "success")
    return yield* refuse(
      sha,
      `its ${check} run on staging ended ${run.conclusion}. Rerun it until it passes, or tag a commit whose run did: ${run.html_url}`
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
export const awaitStagingRuns = Effect.fn("awaitStagingRuns")(function* (
  root: string,
  sha: string
) {
  yield* Effect.all(
    [
      awaitRun("CI", sha, newestStagingRun(root, "ci.yml", sha)),
      awaitRun("e2e", sha, newestStagingRun(root, "e2e.yml", sha)),
    ],
    { concurrency: "unbounded", discard: true }
  )
})
