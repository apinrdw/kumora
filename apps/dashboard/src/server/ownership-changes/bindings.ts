// The ownership-change parse run's Workflow over its binding,
// OWNERSHIP_CHANGE_PARSE (alchemy.run.ts). Kept apart, so code that only uses
// the service never loads the adapter.
import { boundWorkflowAs } from "../archive/workflow-binding.ts"
import { OwnershipChangeParseWorkflow } from "./runs.ts"

export const ownershipChangeParseWorkflowBinding = boundWorkflowAs(
  OwnershipChangeParseWorkflow,
  (env) => env.OWNERSHIP_CHANGE_PARSE
)
