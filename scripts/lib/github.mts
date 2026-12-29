// This repo on GitHub's REST API, read through `gh`.
import { Effect, Schedule, Schema } from "effect"

import { stdoutOf } from "./command.mts"

// `path` is the part after the repo's own, and `answer` the schema of the JSON
// there. A read that fails is tried three times more, 5 seconds apart.
export const readRepo = Effect.fn("readRepo")(function* <S extends Schema.Top>(
  root: string,
  path: string,
  answer: S
) {
  return yield* stdoutOf("gh", ["api", `repos/{owner}/{repo}/${path}`], {
    cwd: root,
  }).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(answer))),
    Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 3 })
  )
})
