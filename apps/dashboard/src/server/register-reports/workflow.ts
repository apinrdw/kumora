// The register-report parse run Workflow, exported from the Worker entry
// (src/worker.ts) as `RegisterReportParse`, the class the dashboard stack
// binds as REGISTER_REPORT_PARSE.
import { makeWorkflow, type WorkflowRun } from "@workspace/server/workflow"
import { Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { RunId } from "../archive/run.ts"
import { disclosureBucketR2 } from "../disclosures/bindings.ts"
import { holdingsDbD1 } from "../holdings/db.ts"
import { registerReportRun } from "./parse-run.ts"
import type { RegisterReportParams } from "./run-result.ts"

export const RegisterReportParse = makeWorkflow(
  Layer.mergeAll(disclosureBucketR2, archiveDbD1, holdingsDbD1),
  ({ id, startedAt, params }: WorkflowRun<RegisterReportParams>, steps) =>
    registerReportRun(steps, {
      id: RunId.make(id),
      startedAt,
      trigger: params.trigger,
    })
)
