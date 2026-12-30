// An archive's run Workflow, as the code that starts and watches its runs
// uses it. Each archive has its own Workflow, which it provides as this
// service: workflow-binding.ts adapts a binding; tests provide an in-memory
// one.
import { Context, Effect, Schema } from "effect"

import { storeFailure } from "../store-failure.ts"
import type { PageRead, Rows } from "./page-read.ts"
import type { RETENTION } from "./retention.ts"
import { RunId, type RunParams } from "./run.ts"

export class DuplicateRunId extends Schema.TaggedError<DuplicateRunId>()(
  "DuplicateRunId",
  { id: RunId }
) {}

export class WorkflowError extends Schema.TaggedError<WorkflowError>()(
  "WorkflowError",
  { operation: Schema.String, id: RunId, cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(
      storeFailure(`The Workflow's ${this.operation}`, this.cause)
    )
  }
}

// A Workflow instance's status, as `status()` reports it.
const RunStatus = Schema.Literals([
  "queued",
  "running",
  "paused",
  "errored",
  "terminated",
  "complete",
  "waiting",
  "waitingForPause",
  "rollingBack",
  "unknown",
])
export type RunStatus = typeof RunStatus.Type

export interface InstanceStatus {
  readonly status: RunStatus
  // The instance's error message, once it has errored.
  readonly error: string | null
}

export interface CreateRun {
  readonly id: RunId
  readonly params: RunParams
  readonly retention: typeof RETENTION
}

export class ArchiveWorkflow extends Context.Service<
  ArchiveWorkflow,
  {
    // Fails with DuplicateRunId while an instance with the id is retained.
    readonly create: (
      options: CreateRun
    ) => Effect.Effect<void, DuplicateRunId | WorkflowError>
    // Undefined when no instance has the id, for example past retention.
    readonly status: (
      id: RunId
    ) => Effect.Effect<InstanceStatus | undefined, WorkflowError>
  }
>()("dashboard/archive/ArchiveWorkflow") {}

// Runs `effect` with `service`, a run's own name for its Workflow, such as a
// parse run's (../holdings/parse-runs.ts), as its ArchiveWorkflow. A plain
// function, as a run's parts are (page-read.ts): it only returns the Effect.
export const onWorkflow =
  <Self>(
    service: Context.Key<Self, Context.Service.Shape<typeof ArchiveWorkflow>>
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideServiceEffect(
      effect,
      ArchiveWorkflow,
      Effect.service(service)
    )

// `read`, a part of a page's read on ArchiveWorkflow, on `service`'s
// Workflow instead, as onWorkflow runs an Effect.
export const readOnWorkflow =
  <Self>(
    service: Context.Key<Self, Context.Service.Shape<typeof ArchiveWorkflow>>
  ) =>
  <Kinds, A, E>(
    read: Omit<PageRead<A, E, ArchiveWorkflow>, "kinds"> & {
      readonly kinds: Kinds
    }
  ) => ({
    ...read,
    read: (rows: ReadonlyArray<Rows>) => onWorkflow(service)(read.read(rows)),
  })
