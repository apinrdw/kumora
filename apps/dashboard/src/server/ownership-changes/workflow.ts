// The ownership-change parse run Workflow, exported from the Worker entry
// (src/worker.ts) as `OwnershipChangeParse`, the class the dashboard stack
// binds as OWNERSHIP_CHANGE_PARSE.
import { makeWorkflow, type WorkflowRun } from "@workspace/server/workflow"
import { Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { RunId } from "../archive/run.ts"
import { disclosureBucketR2 } from "../disclosures/bindings.ts"
import { holdingsDbD1 } from "../holdings/db.ts"
import { ownershipChangeRun } from "./parse-run.ts"
import type { OwnershipChangeParams } from "./run-result.ts"
import { workersAiLive } from "./workers-ai.ts"

export const OwnershipChangeParse = makeWorkflow(
  Layer.mergeAll(disclosureBucketR2, archiveDbD1, holdingsDbD1, workersAiLive),
  ({ id, startedAt, params }: WorkflowRun<OwnershipChangeParams>, steps) =>
    ownershipChangeRun(steps, {
      id: RunId.make(id),
      startedAt,
      trigger: params.trigger,
    })
)
