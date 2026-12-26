// The inferred broker run Workflow, exported from the Worker entry
// (src/worker.ts) as `InferredBrokerMatch`, the class the dashboard stack
// binds as INFERRED_BROKER_MATCH.
import { makeWorkflow, type WorkflowRun } from "@workspace/server/workflow"
import { Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { RunId, type RunParams } from "../archive/run.ts"
import { brokerTotalsDbD1 } from "../broker-totals/db.ts"
import { holdingsDbD1 } from "../holdings/db.ts"
import { recordedDayTrades } from "./day-trades.ts"
import { inferredBrokerRun } from "./match-run.ts"
import type { InferredBrokerTrigger } from "./run-result.ts"

export const InferredBrokerMatch = makeWorkflow(
  Layer.mergeAll(
    archiveDbD1,
    brokerTotalsDbD1,
    holdingsDbD1,
    recordedDayTrades
  ),
  (
    { id, startedAt, params }: WorkflowRun<RunParams<InferredBrokerTrigger>>,
    steps
  ) =>
    inferredBrokerRun(steps, {
      id: RunId.make(id),
      startedAt,
      trigger: params.trigger,
    })
)
