import { Effect, Schema } from "effect"

import { repoRoot } from "./check.mts"
import { stdoutOf } from "./command.mts"

const Projects = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ path: Schema.String }))
)

// The absolute directory of every workspace project, the root's included.
export const workspaceDirs = Effect.gen(function* () {
  const listed = yield* stdoutOf(
    "vp",
    ["exec", "pnpm", "ls", "-r", "--depth", "-1", "--json"],
    { cwd: yield* repoRoot }
  )
  const projects = yield* Schema.decodeEffect(Projects)(listed)
  return projects.map(({ path }) => path)
})
