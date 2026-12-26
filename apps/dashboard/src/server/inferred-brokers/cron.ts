// The inferred broker cron's handler, which runCron (../crons.ts) calls for
// the Worker entry's `scheduled`. It returns a Promise for the reason the
// shareholding archive's (../shareholding/cron.ts) does.
import { runServerEffectResult } from "@workspace/server"
import { Effect, Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { boundArchiveWorkflow } from "../archive/workflow-binding.ts"
import { disclosureBucketR2 } from "../disclosures/bindings.ts"
import { scheduledInferredBrokerRun } from "./runs.ts"

// Decision: a cron runner returns a Promise, standing in for scheduled
// (apps/dashboard/docs/adr/0008-cron-runners-return-a-promise-for-scheduled.md)
export const runInferredBrokerCron = (scheduledTime: number) =>
  runServerEffectResult(
    scheduledInferredBrokerRun(scheduledTime).pipe(
      Effect.provide(
        Layer.mergeAll(
          disclosureBucketR2,
          archiveDbD1,
          boundArchiveWorkflow((env) => env.INFERRED_BROKER_MATCH)
        )
      )
    )
  )
