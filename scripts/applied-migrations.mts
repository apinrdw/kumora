// Fails when a branch changes, renames or deletes a D1 migration that a
// deployed stage may have applied. Alchemy hashes each applied migration and
// refuses the deploy when one changed, even in a comment ("rewritten" history
// in repos/alchemy/packages/sql/src/Migrations/Registry.ts), and nothing local
// fails with it. Two stages apply a branch's migrations: Staging applied every
// migration on the base branch, and a Preview applied every one its branch
// pushed. Spec #479 edited one its Preview had applied and broke every
// dashboard Workers Build; spec #643's apply nearly edited eight on Staging.
// Once pushed, an edit to a migration not yet on the base branch passes here,
// and only the Workers Build is red; its restore then differs from the pushed
// head and fails until it is pushed too. An edit amended or rebased into a
// pushed commit isn't seen either.
// Not a cached test: turbo can't key on git history, and CI's static job
// checks out full history.
import { Console, Effect } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { gitLines, stdoutOf } from "./lib/command.mts"

const migrations = ":(glob)apps/*/*migrations/**"

// The migrations that exist at `rev` and differ at HEAD, which a push would
// ship, or in the working tree, so an edit fails before it is committed: spec
// #1099 checked one, saw it pass, then committed and pushed it in one command.
const touchedSince = Effect.fn("touchedSince")(function* (
  root: string,
  rev: string
) {
  const diff = ["diff", "--name-only", "--no-renames", "--diff-filter=a", rev]
  const committed = yield* gitLines(root, [...diff, "HEAD", "--", migrations])
  const onDisk = yield* gitLines(root, [...diff, "--", migrations])
  return [...committed, ...onDisk]
})

// The newest commits under HEAD that a Preview may have deployed. For a pushed
// branch, where it last met its own pushed head: the meeting point, so a
// migration pushed from elsewhere and not yet pulled doesn't read as deleted.
// For any other, the newest commits a branch on origin holds, which for a
// fixer's child branch are the integration branch's (spec #1045's round-1 fix
// renamed a table that branch had pushed).
const newestPushed = Effect.fn("newestPushed")(function* (root: string) {
  const [branch] = yield* gitLines(root, ["branch", "--show-current"])
  const [own] =
    branch === undefined
      ? []
      : yield* gitLines(root, [
          "for-each-ref",
          "--format=%(refname)",
          `refs/remotes/origin/${branch}`,
        ])
  if (own !== undefined)
    return yield* gitLines(root, ["merge-base", own, "HEAD"])
  const unpushed = yield* gitLines(root, [
    "rev-list",
    "--boundary",
    "HEAD",
    "--not",
    "--remotes=origin",
  ])
  const met = unpushed
    .filter((line) => line.startsWith("-"))
    .map((line) => line.slice(1))
  if (met.length === 0) return ["HEAD"]
  // A child that merged its parent again met it twice; only the later counts.
  return yield* gitLines(root, ["merge-base", "--independent", ...met])
})

export const checkAppliedMigrations = Effect.fn("checkAppliedMigrations")(
  function* (root: string, base: string) {
    const mergeBase = (yield* stdoutOf("git", ["merge-base", base, "HEAD"], {
      cwd: root,
    })).trim()
    const onBase = yield* touchedSince(root, mergeBase)
    const pushed = yield* newestPushed(root)
    const onPreview = (yield* Effect.forEach(pushed, (rev) =>
      touchedSince(root, rev)
    )).flat()
    const touched = [...new Set([...onBase, ...onPreview])].sort()
    if (touched.length > 0)
      return yield* new CheckFailed({
        summary: `These D1 migrations exist on ${base} or on a pushed branch this one builds on, so Staging or a Preview has applied them, and Alchemy refuses to deploy one that changed, even in a comment. Restore each as it was there (\`git checkout <that ref> -- <file>\`) and write the change as a new migration:`,
        findings: touched,
      })
    yield* Console.log(
      `No applied D1 migration changed since ${base} or the last push.`
    )
  }
)
