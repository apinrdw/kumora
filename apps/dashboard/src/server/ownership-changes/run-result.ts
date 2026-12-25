// An ownership-change parse run's result: written to its ArchiveDb row while
// it runs and when it ends, and returned as the Workflow instance's output.
import { StockCode } from "@workspace/relay"
import { DateTime, Effect, Schema, Struct } from "effect"

import { type Run, RunId, RunOutcome, type RunParams } from "../archive/run.ts"
import { DisclosureKey } from "../disclosures/key.ts"

export const OwnershipChangeTrigger = Schema.Literals(["cron", "admin"])
export type OwnershipChangeTrigger = typeof OwnershipChangeTrigger.Type

// What `create` passes the Workflow (OWNERSHIP_CHANGE_PARSE in
// alchemy.run.ts).
export type OwnershipChangeParams = RunParams<OwnershipChangeTrigger>

// An ownership change that couldn't be read, or that Workers AI couldn't be
// asked about. Its message never quotes the attachment.
const OwnershipChangeFailure = Schema.Struct({
  disclosure: DisclosureKey,
  // Null when IDX names none, or it wasn't reached.
  stockCode: Schema.NullOr(StockCode),
  // At most MAX_RUN_ERROR_LENGTH characters.
  message: Schema.String,
})
export type OwnershipChangeFailure = typeof OwnershipChangeFailure.Type

export const OwnershipChangeResult = Schema.Struct({
  id: RunId,
  trigger: OwnershipChangeTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // Ownership changes read into rows, of which some don't add up.
  changesParsed: Schema.Number,
  changesNotAddingUp: Schema.Number,
  // Ownership changes no answer could be read for; any makes the run
  // partial.
  changesFailed: Schema.Number,
  // Ownership changes left for the next run, as Workers AI was down, slow
  // or refusing, or a store couldn't be reached; any makes the run partial.
  changesWaiting: Schema.Number,
  // Of those waiting, the ones Workers AI itself left: down, slow or
  // refusing. Not a stage that binds no AI, nor a store that couldn't be
  // reached. What the disclosure status's alarm counts.
  changesRefused: Schema.Number,
  // Ownership changes left for the next WIB day, as the day's Workers AI spend
  // reached DAILY_SPEND_CAP_TICKS (spend.ts); any makes the run partial.
  changesOverCap: Schema.Number,
  // Why Workers AI last refused, null when it didn't: what the disclosure
  // status shows of Workers AI refusing.
  refusalError: Schema.NullOr(Schema.String),
  // The first MAX_FAILURES_SHOWN failed and waiting.
  failures: Schema.Array(OwnershipChangeFailure),
  // What the run's Workers AI answers cost, in ticks of 1e-10 USD: all its
  // rows in ai_spend (spentInRun in spend.ts), retried reads' and waiting
  // ones' included.
  costTicks: Schema.Number,
  // Whether it left ownership changes for the next run, past
  // MAX_CHANGES_PER_RUN, that a run could read on its WIB day: not those
  // over that day's cap (parse-run.ts).
  more: Schema.Boolean,
  // At most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
})
export type OwnershipChangeResult = typeof OwnershipChangeResult.Type

// A run as the run log shows it.
export const OwnershipChangeSummary = OwnershipChangeResult.mapFields(
  Struct.pick([
    "id",
    "trigger",
    "startedAt",
    "finishedAt",
    "outcome",
    "changesParsed",
    "changesFailed",
    "changesWaiting",
    "changesRefused",
    "changesOverCap",
  ])
)
export type OwnershipChangeSummary = typeof OwnershipChangeSummary.Type

export const runningOwnershipChangeResult = Effect.fnUntraced(function* (
  run: Run<OwnershipChangeTrigger>
) {
  return OwnershipChangeResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    changesParsed: 0,
    changesNotAddingUp: 0,
    changesFailed: 0,
    changesWaiting: 0,
    changesRefused: 0,
    changesOverCap: 0,
    refusalError: null,
    failures: [],
    costTicks: 0,
    more: false,
    error: null,
  })
})
