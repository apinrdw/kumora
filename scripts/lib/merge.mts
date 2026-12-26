import { Effect } from "effect"

import { gitLines } from "./command.mts"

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

// A renamed file is listed under both names.
export const changedFiles = Effect.fn("changedFiles")(function* (
  root: string,
  from: string,
  to: string
) {
  return yield* gitLines(root, [
    "diff",
    "--no-renames",
    "--name-only",
    from,
    to,
  ])
})
