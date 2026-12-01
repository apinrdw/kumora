// The profile snapshot run Workflow, exported from the Worker entry
// (src/worker.ts) as `ProfileSnapshot`, the class the dashboard stack binds
// as PROFILE_SNAPSHOT.
import { makeWorkflow, type WorkflowRun } from "@workspace/server/workflow"
import { Layer } from "effect"
import { FetchHttpClient } from "effect/http"

import { archiveDbD1 } from "../archive/archive-db.ts"
import { RunId } from "../archive/run.ts"
import type { ProfileSnapshotParams } from "./run-result.ts"
import { profileSnapshotRun } from "./snapshot-run.ts"

export const ProfileSnapshot = makeWorkflow(
  Layer.merge(archiveDbD1, FetchHttpClient.layer),
  ({ id, startedAt, params }: WorkflowRun<ProfileSnapshotParams>, steps) =>
    profileSnapshotRun(steps, {
      id: RunId.make(id),
      startedAt,
      trigger: params.trigger,
    })
)
