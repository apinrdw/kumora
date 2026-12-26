// An inferred broker run's result: written to its ArchiveDb row as it starts
// and as it ends, and returned as the Workflow instance's output.
import { DateTime, Effect, Schema } from "effect"

import { type Run, RunId, RunOutcome } from "../archive/run.ts"

// The cron alone starts it.
export const InferredBrokerTrigger = Schema.Literals(["cron"])
export type InferredBrokerTrigger = typeof InferredBrokerTrigger.Type

export const InferredBrokerResult = Schema.Struct({
  id: RunId,
  trigger: InferredBrokerTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // Filed days matched, and those whose step failed; any makes the run
  // partial.
  daysMatched: Schema.Number,
  daysFailed: Schema.Number,
  // Why the run ended early, at most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
})
export type InferredBrokerResult = typeof InferredBrokerResult.Type

export const runningInferredBrokerResult = Effect.fnUntraced(function* (
  run: Run<InferredBrokerTrigger>
) {
  return InferredBrokerResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    daysMatched: 0,
    daysFailed: 0,
    error: null,
  })
})
