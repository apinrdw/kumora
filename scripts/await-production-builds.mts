import { Effect } from "effect"

import { repoRoot } from "./lib/check.mts"
import { runScript } from "./lib/run.mts"
import { awaitProductionBuilds } from "./production-builds.mts"

// node scripts/await-production-builds.mts <sha> <the Release's published_at>
runScript(
  Effect.flatMap(repoRoot, (root) =>
    awaitProductionBuilds(root, process.argv[2] ?? "", process.argv[3] ?? "")
  )
)
