import { Effect } from "effect"

import { gitLines, stdoutOf } from "./command.mts"

// The two sides of GitHub's merge of a PR: its base branch before the merge,
// then the PR's head. Undefined for a commit that merges nothing, and for one
// whose parents a shallow clone lacks.
export const mergeParents = Effect.fn("mergeParents")(function* (
  root: string,
  sha: string
) {
  const [line = ""] = yield* gitLines(root, [
    "rev-list",
    "--parents",
    "-n1",
    sha,
  ])
  const [, before, head] = line.split(" ")
  return before === undefined || head === undefined
    ? undefined
    : { before, head }
})

// A renamed file is listed under both names. `-z` keeps git from quoting a name
// outside ASCII, which no path pattern would match.
export const changedFiles = Effect.fn("changedFiles")(function* (
  root: string,
  from: string,
  to: string
) {
  const names = yield* stdoutOf(
    "git",
    ["diff", "--no-renames", "--name-only", "-z", from, to],
    { cwd: root }
  )
  return names.split("\0").filter((name) => name !== "")
})
