// The inferred broker cron's handler, which runCron (../crons.ts) calls for
// the Worker entry's `scheduled`. It returns a Promise for the reason the
// shareholding archive's (../shareholding/cron.ts) does. The run keeps no
// record of its own: what it matched is in HoldingsDb and its log lines, and
// two at once would write the same rows.
import { runServerEffectResult } from "@workspace/server"
import { Effect } from "effect"

import { RETENTION } from "../archive/retention.ts"
import { hourlyRunIdAt } from "../archive/run.ts"
import { boundArchiveWorkflow } from "../archive/workflow-binding.ts"
import { ArchiveWorkflow } from "../archive/workflow.ts"

// Decision: a cron runner returns a Promise, standing in for scheduled
// (apps/dashboard/docs/adr/0008-cron-runners-return-a-promise-for-scheduled.md)
export const runInferredBrokerCron = (scheduledTime: number) =>
  runServerEffectResult(
    Effect.gen(function* () {
      const id = yield* hourlyRunIdAt("cron", scheduledTime)
      yield* (yield* ArchiveWorkflow)
        .create({ id, params: { trigger: "cron" }, retention: RETENTION })
        .pipe(
          // A second firing for the same scheduled time.
          Effect.catchTag("DuplicateRunId", () =>
            Effect.logInfo(`Inferred broker run ${id} already started`)
          )
        )
    }).pipe(
      Effect.provide(boundArchiveWorkflow((env) => env.INFERRED_BROKER_MATCH))
    )
  )
