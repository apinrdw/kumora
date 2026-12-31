// The checks of the whole repo that no turbo task can cache or that need no
// test runner. One process runs them all, and one that fails or crashes hides
// no other.
import type { NodeServices } from "@effect/platform-node"
import { Console, Effect, Exit } from "effect"

import { CheckFailed, repoRoot } from "./lib/check.mts"
import { report } from "./lib/run.mts"

type Checks<R> = Readonly<Record<string, Effect.Effect<unknown, unknown, R>>>

// Each check loads its module when its turn comes, so one that doesn't load
// fails alone. page-modules stays last: it runs Vite, whose plugins could end
// the process.
export const repoChecks: Checks<NodeServices.NodeServices> = {
  "skill-links": Effect.gen(function* () {
    const { checkSkillLinks } = yield* Effect.promise(
      () => import("./skill-links.mts")
    )
    yield* checkSkillLinks(yield* repoRoot)
  }),
  "decision-docs": Effect.gen(function* () {
    const { checkDecisionDocs } = yield* Effect.promise(
      () => import("./decision-docs.mts")
    )
    yield* checkDecisionDocs(yield* repoRoot)
  }),
  "oxlint-overrides": Effect.gen(function* () {
    const { checkOxlintOverrides } = yield* Effect.promise(
      () => import("./oxlint-overrides.mts")
    )
    const config = yield* Effect.promise(() => import("../vite.config.ts"))
    yield* checkOxlintOverrides(config.default.lint)
  }),
  "extension-version": Effect.gen(function* () {
    const { baseRef, checkExtensionVersion } = yield* Effect.promise(
      () => import("./extension-version.mts")
    )
    yield* checkExtensionVersion(yield* repoRoot, yield* baseRef)
  }),
  // A bump that missed a file is caught on its PR, not when its Release tag is
  // pushed.
  "release-version": Effect.gen(function* () {
    const { checkReleaseVersions } = yield* Effect.promise(
      () => import("./release-tag.mts")
    )
    yield* checkReleaseVersions(yield* repoRoot)
  }),
  "vp-version": Effect.gen(function* () {
    const { checkVpVersion } = yield* Effect.promise(
      () => import("./vp-version.mts")
    )
    yield* checkVpVersion(yield* repoRoot)
  }),
  "applied-migrations": Effect.gen(function* () {
    const { checkAppliedMigrations } = yield* Effect.promise(
      () => import("./applied-migrations.mts")
    )
    const { baseRef } = yield* Effect.promise(
      () => import("./extension-version.mts")
    )
    yield* checkAppliedMigrations(yield* repoRoot, yield* baseRef)
  }),
  "page-modules": Effect.gen(function* () {
    const { checkPageModules, pageRules } = yield* Effect.promise(
      () => import("./page-modules.mts")
    )
    const { buildDashboardClient } = yield* Effect.promise(
      () => import("../apps/dashboard/scripts/client-build.ts")
    )
    yield* checkPageModules(yield* buildDashboardClient, pageRules)
  }),
}

// Runs the named checks, or all of them when none is named.
export const runRepoChecks = Effect.fn("runRepoChecks")(function* <R>(
  checks: Checks<R>,
  names: ReadonlyArray<string>
) {
  const known = Object.keys(checks)
  const unknown = names.filter((name) => !known.includes(name))
  if (unknown.length > 0)
    return yield* new CheckFailed({
      summary: `No repo check is called ${unknown.join(" or ")}. There are:`,
      findings: known,
    })
  const failed: Array<string> = []
  for (const [name, check] of Object.entries(checks)) {
    if (names.length > 0 && !names.includes(name)) continue
    const exit = yield* Effect.exit(check)
    if (Exit.isSuccess(exit)) continue
    failed.push(name)
    yield* Console.error(`${name} failed:`)
    yield* report(exit.cause)
  }
  if (failed.length > 0)
    return yield* new CheckFailed({
      summary:
        "These repo checks failed. `node scripts/check-repo.mts <name>` runs one alone:",
      findings: failed,
    })
})
