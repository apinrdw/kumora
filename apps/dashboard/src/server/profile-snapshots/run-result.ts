// A profile snapshot run's result: written to its ArchiveDb row while it
// runs and when it ends, and returned as the Workflow instance's output.
import { StockCode } from "@workspace/relay"
import { DateTime, Effect, Schema, Struct } from "effect"

import { type Run, RunId, RunOutcome, type RunParams } from "../archive/run.ts"

export const ProfileSnapshotTrigger = Schema.Literals(["cron", "admin"])
export type ProfileSnapshotTrigger = typeof ProfileSnapshotTrigger.Type

// What `create` passes the Workflow (PROFILE_SNAPSHOT in alchemy.run.ts).
export type ProfileSnapshotParams = RunParams<ProfileSnapshotTrigger>

// What a run keeps of a company's profile: its own listing identity, and
// IDX's four lists.
export const ProfileList = Schema.Literals([
  "listing",
  "directors",
  "commissioners",
  "shareholders",
  "subsidiaries",
])
export type ProfileList = typeof ProfileList.Type

// A company whose profile couldn't be read: it keeps its last copy, and the
// next run reads it again. Its message is one of the fixed texts of
// profile.ts, so a record never quotes what a profile holds.
const ProfileFailure = Schema.Struct({
  code: StockCode,
  message: Schema.String,
})
export type ProfileFailure = typeof ProfileFailure.Type

// The lists a company's profile gave empty where the last copy had rows: each
// stays as it was.
const KeptLists = Schema.Struct({
  code: StockCode,
  lists: Schema.Array(ProfileList),
})
export type KeptLists = typeof KeptLists.Type

export const ProfileSnapshotResult = Schema.Struct({
  id: RunId,
  trigger: ProfileSnapshotTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // The codes IDX lists, at most MAX_PROFILES (../sectors/sync.ts). A run
  // ended early reads fewer.
  companies: Schema.Number,
  // Companies read, with a list stored anew and without one.
  changed: Schema.Number,
  unchanged: Schema.Number,
  // Every company that failed, and every one with a list kept, in code
  // order. A company kept is among the read, never among the failed.
  failures: Schema.Array(ProfileFailure),
  kept: Schema.Array(KeptLists),
  // Why the run ended early, at most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
})
export type ProfileSnapshotResult = typeof ProfileSnapshotResult.Type

// A run as the day log shows it.
export const ProfileSnapshotSummary = Schema.Struct({
  ...ProfileSnapshotResult.mapFields(
    Struct.pick([
      "id",
      "trigger",
      "startedAt",
      "finishedAt",
      "outcome",
      "changed",
    ])
  ).fields,
  // How many companies failed, and how many had a list kept.
  failureCount: Schema.Number,
  keptCount: Schema.Number,
})
export type ProfileSnapshotSummary = typeof ProfileSnapshotSummary.Type

export const runningProfileSnapshot = Effect.fnUntraced(function* (
  run: Run<ProfileSnapshotTrigger>
) {
  return ProfileSnapshotResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    companies: 0,
    changed: 0,
    unchanged: 0,
    failures: [],
    kept: [],
    error: null,
  })
})
