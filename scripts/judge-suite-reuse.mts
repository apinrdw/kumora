import { Console, Effect, FileSystem } from "effect"

import { repoRoot } from "./lib/check.mts"
import { runScript } from "./lib/run.mts"
import { suiteReuse, unitTests } from "./suite-reuse.mts"

// node scripts/judge-suite-reuse.mts <commit> <GITHUB_OUTPUT file>
// Writes reused=true only for a reuse, so a break leaves the output unset and
// the suite runs.
runScript(
  Effect.gen(function* () {
    const root = yield* repoRoot
    const { reuse, why } = yield* suiteReuse(
      root,
      unitTests,
      process.argv[2] ?? "HEAD"
    )
    yield* Console.log(why)
    if (!reuse) return
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(process.argv[3] ?? "/dev/null", "reused=true\n", {
      flag: "a",
    })
  })
)
