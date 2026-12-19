// The attachment migration run's Workflow over its binding,
// ATTACHMENT_MIGRATION (alchemy.run.ts). Kept apart, so code that only uses
// the service never loads the adapter.
import { boundWorkflowAs } from "../archive/workflow-binding.ts"
import { AttachmentMigrationWorkflow } from "./runs.ts"

export const attachmentMigrationWorkflowBinding = boundWorkflowAs(
  AttachmentMigrationWorkflow,
  (env) => env.ATTACHMENT_MIGRATION
)
