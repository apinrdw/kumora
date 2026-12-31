import { Effect } from "effect"
import { Stdio } from "effect/Stdio"

import { runScript } from "./lib/run.mts"
import { repoChecks, runRepoChecks } from "./repo-checks.mts"

// node scripts/check-repo.mts [name...]
runScript(
  Effect.gen(function* () {
    yield* runRepoChecks(repoChecks, yield* (yield* Stdio).args)
  })
)
