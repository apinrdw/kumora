// The day log's runs: the archive run's and the four parse runs' recent runs
// as one list (spec apinrdw/kumora#824, "Day log").
import { Effect } from "effect"

import type { RunKind } from "../archive/run.ts"
import type { ParseRunSummary } from "../holdings/parse-run-result.ts"
import type { RunSummary } from "./run-result.ts"

// The run kinds of the shareholding archive's parse runs.
type ParseRunKind = Exclude<RunKind, "archive" | "parse-securities-holdings">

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
