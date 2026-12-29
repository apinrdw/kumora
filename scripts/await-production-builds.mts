import { Effect, Schema } from "effect"

import { repoRoot } from "./lib/check.mts"
import { runScript } from "./lib/run.mts"
import { awaitProductionBuilds } from "./production-builds.mts"

const Arguments = Schema.Tuple([
  Schema.NonEmptyString,
  Schema.DateTimeUtcFromString,
])

// node scripts/await-production-builds.mts <sha> <the Release's published_at>
runScript(
  Effect.gen(function* () {
    const [sha, published] = yield* Schema.decodeUnknownEffect(Arguments)(
      process.argv.slice(2)
    )
    yield* awaitProductionBuilds(yield* repoRoot, sha, published)
  })
)
