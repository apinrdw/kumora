// A KSEI archive run's result: written to its ArchiveDb row while it runs
// and when it ends, and returned as the Workflow instance's output. The admin
// page reads it back with this Schema (spec apinrdw/kumora#327, "Run result
// shape").
import { DateTime, Effect, Schema, Struct } from "effect"

import { type Run, RunId, type RunParams, RunOutcome } from "../archive/run.ts"
import { KseiReportKind } from "./kind.ts"

// deep: a Deep backfill, which is the scheduled pass, then the files older
// than the listing (deep.ts).
export const KseiTrigger = Schema.Literals(["cron", "admin", "deep"])
export type KseiTrigger = typeof KseiTrigger.Type

// What `create` passes the Workflow (KSEI_ARCHIVE in alchemy.run.ts).
export type KseiParams = RunParams<KseiTrigger>

export const ListingFailure = Schema.Struct({
  kind: KseiReportKind,
  message: Schema.String,
})

// What a Deep backfill found beyond the scheduled pass.
const DeepFinds = Schema.Struct({
  // Filenames stored from a list of known names, which a run fetched before
  // it probed until December 2026. No new record has it.
  // Decision: old run records keep the files found from the seed
  // (apps/dashboard/docs/adr/0052-old-run-records-still-decode.md)
  foundFromSeed: Schema.optionalKey(Schema.Array(Schema.String)),
  // Filenames a probe found and the run stored, each with `listing: null`.
  foundByProbing: Schema.Array(Schema.String),
  // Per kind, the probed months (`YYYY-MM`) no probe found a file for, oldest
  // first. They don't make a run partial. The admin page's coverage reads them
  // from the latest Deep backfill with finds (lastKseiDeepBackfills, runs.ts).
  monthsNotFound: Schema.Record(KseiReportKind, Schema.Array(Schema.String)),
  // Probe steps that still failed after their retries: their months are
  // neither found nor not found, and the run is partial.
  probeFailures: Schema.Array(
    Schema.Struct({
      kind: KseiReportKind,
      year: Schema.Number,
      message: Schema.String,
    })
  ),
})
export type DeepFinds = typeof DeepFinds.Type

export const KseiRunResult = Schema.Struct({
  id: RunId,
  trigger: KseiTrigger,
  // ISO instants.
  startedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
  outcome: RunOutcome,
  // Files under a filename the archive didn't hold.
  reportsAdded: Schema.Number,
  // Changed files under a filename it already held.
  newVersions: Schema.Number,
  // Held filenames checked for a changed ETag.
  reportsChecked: Schema.Number,
  // Filenames stored whose MD5 isn't their ETag. They don't make a run
  // partial.
  md5Mismatches: Schema.Array(Schema.String),
  // The kinds whose listing couldn't be read, which the run skipped.
  listingFailures: Schema.Array(ListingFailure),
  // Filenames the run couldn't store; the next run retries them.
  notStored: Schema.Array(Schema.String),
  // At most MAX_RUN_ERROR_LENGTH characters.
  error: Schema.NullOr(Schema.String),
  // A Deep backfill's finds, once it has ended; null for any other run.
  // Decision: old run records, from before Deep backfill, still decode
  // (apps/dashboard/docs/adr/0052-old-run-records-still-decode.md)
  deep: Schema.NullOr(DeepFinds).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null))
  ),
})
export type KseiRunResult = typeof KseiRunResult.Type

// A run as the day log shows it.
export const KseiRunSummary = Schema.Struct({
  ...KseiRunResult.mapFields(
    Struct.pick([
      "id",
      "trigger",
      "startedAt",
      "finishedAt",
      "outcome",
      "reportsAdded",
      "newVersions",
    ])
  ).fields,
  // How many stored filenames' MD5s differ from their ETags.
  md5MismatchCount: Schema.Number,
  // How many listings it couldn't read.
  listingFailureCount: Schema.Number,
  // How many filenames it couldn't store.
  notStoredCount: Schema.Number,
  // How many of a Deep backfill's probes failed: null for a run without
  // finds.
  probeFailureCount: Schema.NullOr(Schema.Number),
})
export type KseiRunSummary = typeof KseiRunSummary.Type

export const runningKseiResult = Effect.fnUntraced(function* (
  run: Run<KseiTrigger>
) {
  return KseiRunResult.make({
    id: run.id,
    trigger: run.trigger,
    startedAt: DateTime.formatIso(DateTime.fromDateUnsafe(run.startedAt)),
    finishedAt: null,
    outcome: "running",
    reportsAdded: 0,
    newVersions: 0,
    reportsChecked: 0,
    md5Mismatches: [],
    listingFailures: [],
    notStored: [],
    error: null,
    deep: null,
  })
})
