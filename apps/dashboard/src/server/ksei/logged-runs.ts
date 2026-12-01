// The KSEI day log's runs: the KSEI archive runs' and the KSEI parse runs'
// recent runs as one list (spec apinrdw/kumora#836, "Day log").
import { Effect, Schema } from "effect"

import { RunId, type RunKind } from "../archive/run.ts"
import type { RunView } from "../archive/run-view.ts"
import type {
  ParseRunResult,
  ParseRunSummary,
} from "../holdings/parse-run-result.ts"
import type { KseiRunResult, KseiRunSummary } from "./run-result.ts"

// Names one of the day log's runs: an id alone repeats across kinds.
export const KseiLoggedRunKey = Schema.Struct({
  kind: Schema.Literals([
    "archive",
    "parse-securities-holdings",
  ] as const satisfies ReadonlyArray<RunKind>),
  id: RunId,
})
export type KseiLoggedRunKey = typeof KseiLoggedRunKey.Type

// A run the day log opened, with its whole record.
export type OpenedKseiRun = (
  | { readonly kind: "archive"; readonly run: RunView<KseiRunResult> }
  | {
      readonly kind: "parse-securities-holdings"
      readonly run: RunView<ParseRunResult>
    }
) & {
  // When it was read, for a running run's time so far: an ISO instant.
  readonly now: string
}

export type KseiLoggedRun =
  | (KseiRunSummary & { readonly kind: "archive" })
  | (ParseRunSummary & { readonly kind: "parse-securities-holdings" })

// Both kinds' runs, newest first.
export const kseiLoggedRuns = Effect.fnUntraced(function* (
  archiveRuns: ReadonlyArray<KseiRunSummary>,
  parseRuns: ReadonlyArray<ParseRunSummary>
) {
  return [
    ...parseRuns.map((run): KseiLoggedRun => ({
      ...run,
      kind: "parse-securities-holdings",
    })),
    ...archiveRuns.map((run): KseiLoggedRun => ({ ...run, kind: "archive" })),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
})
