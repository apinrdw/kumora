// Whether this Worker's stage runs the schedule, by the Stage kind its stack
// bound (alchemy.run.ts). Read on the server only: a page gets what it decides.
// Decision: the Worker learns its stage kind from its stack
// (apps/dashboard/docs/adr/0150-the-worker-learns-its-stage-kind-from-its-stack.md)
import { WorkerEnv } from "@workspace/server"
import { Effect } from "effect"

import { runsSourceCrons } from "./stage-crons.ts"

export const runsSchedule = Effect.flatMap(WorkerEnv, (env) =>
  runsSourceCrons(env.STAGE_KIND)
)
