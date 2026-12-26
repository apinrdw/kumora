// The inferred broker run's starts.
import { Effect } from "effect"

import { RETENTION } from "../archive/retention.ts"
import { hourlyRunIdAt } from "../archive/run.ts"
import { ArchiveWorkflow } from "../archive/workflow.ts"

// What the cron's firing runs (cron.ts): a run named after its hour.
export const scheduledInferredBrokerRun = Effect.fnUntraced(function* (
  scheduledTime: number
) {
  const id = yield* hourlyRunIdAt("cron", scheduledTime)
  yield* (yield* ArchiveWorkflow)
    .create({ id, params: { trigger: "cron" }, retention: RETENTION })
    .pipe(
      // A second firing for the same scheduled time.
      Effect.catchTag("DuplicateRunId", () =>
        Effect.logInfo(`Inferred broker run ${id} already started`)
      )
    )
})
