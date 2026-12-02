// The profile snapshot run's Workflow over its binding, PROFILE_SNAPSHOT
// (alchemy.run.ts). Kept apart, so code that only uses the service never
// loads the adapter.
import { boundWorkflowAs } from "../archive/workflow-binding.ts"
import { ProfileSnapshotWorkflow } from "./runs.ts"

export const profileSnapshotWorkflowBinding = boundWorkflowAs(
  ProfileSnapshotWorkflow,
  (env) => env.PROFILE_SNAPSHOT
)
