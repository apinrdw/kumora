import { Effect } from "effect"

import { repoRoot } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"
import { runScript } from "./lib/run.mts"
import { awaitStagingRuns, markRefusal } from "./release-ci.mts"
import { checkReleaseTag, wibDate } from "./release-tag.mts"

// node scripts/judge-release-tag.mts <tag> <push|release> <GITHUB_ENV file>
runScript(
  markRefusal(
    Effect.gen(function* () {
      const root = yield* repoRoot
      const today =
        process.argv[3] === "release" ? undefined : yield* wibDate(new Date())
      const judge = checkReleaseTag(root, process.argv[2] ?? "", today)
      yield* awaitStagingRuns(root, yield* judge)
      // Each tag has a concurrency group of its own (release.yml), so another
      // tag's Release may have moved main during the wait.
      yield* stdoutOf("git", ["fetch", "origin"], { cwd: root })
      yield* judge
    }),
    process.argv[4] ?? "/dev/null"
  )
)
