// The day log's runs: the archive run's and the four parse runs' recent runs
// as one list (spec apinrdw/kumora#824, "Day log").
import { Effect, Schema } from "effect"

import { RunId, type RunKind } from "../archive/run.ts"
import type { RunView } from "../archive/run-view.ts"
import type {
  ParseRunResult,
  ParseRunSummary,
} from "../holdings/parse-run-result.ts"
import type { ParsedKind } from "./kind.ts"
import type { ArchiveRunResult, RunSummary } from "./run-result.ts"

// The run kinds of the shareholding archive's parse runs.
const PARSE_RUN_KINDS = [
  "parse-investor-classification",
  "parse-investor-type",
  "parse-above-1",
  "parse-above-5",
] as const satisfies ReadonlyArray<RunKind>
type ParseRunKind = (typeof PARSE_RUN_KINDS)[number]

// The report kind each parses.
export const PARSED_KIND = {
  "parse-investor-classification": "investor-classification",
  "parse-investor-type": "investor-type",
  "parse-above-1": "above-1",
  "parse-above-5": "above-5",
} as const satisfies Record<ParseRunKind, ParsedKind>

// Names one of the day log's runs: an id alone repeats across kinds.
export const LoggedRunKey = Schema.Struct({
  kind: Schema.Literals(["archive", ...PARSE_RUN_KINDS]),
  id: RunId,
})
export type LoggedRunKey = typeof LoggedRunKey.Type

// A run the day log opened, with its whole record.
export type OpenedRun = (
  | { readonly kind: "archive"; readonly run: RunView<ArchiveRunResult> }
  | { readonly kind: ParseRunKind; readonly run: RunView<ParseRunResult> }
) & {
  // When it was read, for a running run's time so far: an ISO instant.
  readonly now: string
}

export type LoggedRun =
  | (RunSummary & { readonly kind: "archive" })
  | (ParseRunSummary & { readonly kind: ParseRunKind })

// Every kind's runs, newest first. Runs that started together keep the order
// of the kinds here.
export const loggedRuns = Effect.fnUntraced(function* (
  recent: { readonly archive: ReadonlyArray<RunSummary> } & {
    readonly [Kind in ParseRunKind]: ReadonlyArray<ParseRunSummary>
  }
) {
  const parses = (kind: ParseRunKind) =>
    recent[kind].map((run): LoggedRun => ({ ...run, kind }))
  return [
    ...recent.archive.map((run): LoggedRun => ({ ...run, kind: "archive" })),
    ...parses("parse-investor-classification"),
    ...parses("parse-investor-type"),
    ...parses("parse-above-1"),
    ...parses("parse-above-5"),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
})
