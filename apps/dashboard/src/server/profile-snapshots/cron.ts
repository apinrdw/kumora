// The profile snapshot cron's handler, which runCron (../crons.ts) calls for
// the Worker entry's `scheduled`. It returns a Promise for the reason the
// shareholding archive's (../shareholding/cron.ts) does.
import { runServerEffectResult } from "@workspace/server"
import { Effect, Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { boundArchiveWorkflow } from "../archive/workflow-binding.ts"
import { archiveBucketR2 } from "../shareholding/bindings.ts"
import { scheduledProfileSnapshotRun } from "./runs.ts"

// Decision: a cron runner returns a Promise, standing in for scheduled
// (apps/dashboard/docs/adr/0008-cron-runners-return-a-promise-for-scheduled.md)
export const runProfileSnapshotCron = (scheduledTime: number) =>
  runServerEffectResult(
    scheduledProfileSnapshotRun(scheduledTime).pipe(
      Effect.provide(
        Layer.mergeAll(
          archiveBucketR2,
          archiveDbD1,
          boundArchiveWorkflow((env) => env.PROFILE_SNAPSHOT)
        )
      )
    )
  )
