import { Console, Effect, FileSystem } from "effect"

import { CheckFailed, repoRoot } from "./lib/check.mts"
import { runScript } from "./lib/run.mts"
import { e2e, suiteReuse, unitTests } from "./suite-reuse.mts"

// node scripts/judge-suite-reuse.mts <e2e|unit-tests> <commit> <push|pull_request> <GITHUB_OUTPUT file>
// Writes reused=true only for a reuse, so a break leaves the output unset and
// the suite runs.
runScript(
  Effect.gen(function* () {
    const [, , name, sha = "", event, output = "/dev/null"] = process.argv
    const suite = [e2e, unitTests].find(({ job }) => job === name)
    if (
      suite === undefined ||
      sha === "" ||
      (event !== "push" && event !== "pull_request")
    )
      return yield* new CheckFailed({
        summary:
          "Usage: node scripts/judge-suite-reuse.mts <e2e|unit-tests> <commit> <push|pull_request> <GITHUB_OUTPUT file>",
        findings: [],
      })
    const { reuse, why } = yield* suiteReuse(yield* repoRoot, suite, sha, event)
    yield* Console.log(why)
    if (!reuse) return
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(output, "reused=true\n", { flag: "a" })
  })
)
