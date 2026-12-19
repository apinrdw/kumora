// The attachment migration run Workflow, exported from the Worker entry
// (src/worker.ts) as `AttachmentMigration`, the class the dashboard stack
// binds as ATTACHMENT_MIGRATION.
import { makeWorkflow, type WorkflowRun } from "@workspace/server/workflow"
import { Layer } from "effect"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { RunId } from "../archive/run.ts"
import { disclosureBucketR2 } from "../disclosures/bindings.ts"
import { attachmentMigrationRun } from "./migration-run.ts"
import type { AttachmentMigrationParams } from "./run-result.ts"

export const AttachmentMigration = makeWorkflow(
  Layer.mergeAll(disclosureBucketR2, archiveDbD1),
  ({ id, startedAt, params }: WorkflowRun<AttachmentMigrationParams>, steps) =>
    attachmentMigrationRun(steps, {
      id: RunId.make(id),
      startedAt,
      trigger: params.trigger,
    })
)
