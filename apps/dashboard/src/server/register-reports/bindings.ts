// The register-report parse run's Workflow over its binding,
// REGISTER_REPORT_PARSE (alchemy.run.ts). Kept apart, so code that only uses
// the service never loads the adapter.
import { boundWorkflowAs } from "../archive/workflow-binding.ts"
import { RegisterReportParseWorkflow } from "./runs.ts"

export const registerReportParseWorkflowBinding = boundWorkflowAs(
  RegisterReportParseWorkflow,
  (env) => env.REGISTER_REPORT_PARSE
)
