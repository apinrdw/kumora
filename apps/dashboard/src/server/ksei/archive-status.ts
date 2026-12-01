// The KSEI archive status (GLOSSARY.md) and what asks for an admin, judged
// from what the admin page read, so it can't disagree with the page. A job is
// judged by its last finished run, so a problem stays listed while its rerun
// is in progress. Spec apinrdw/kumora#836, "KSEI archive status".
import { DateTime, Effect } from "effect"

import type { LastRuns } from "../archive/runs.ts"
import type { ParseRunResult } from "../holdings/parse-run-result.ts"
import type { ArchiveStatus } from "../shareholding/archive-status.ts"
import type { CoverageMonth, KseiCoverage } from "./coverage.ts"
import type { KseiRunResult } from "./run-result.ts"
import { kseiDeadline } from "./schedule.ts"

/** One problem. Its wording is the page's (needs-attention.tsx). */
export type KseiAttention =
  // The last finished KSEI archive run, a Deep backfill included, failed or
  // was partial.
  | {
      readonly _tag: "ArchiveRun"
      readonly run: KseiRunResult
      readonly rerunning: boolean
    }
  // The last finished KSEI parse run failed or was partial.
  | {
      readonly _tag: "ParseRun"
      readonly run: ParseRunResult
      readonly rerunning: boolean
    }

export type KseiRunInProgress = "archive-run" | "deep-backfill" | "parse-run"

export interface KseiArchiveStatus {
  readonly state: ArchiveStatus["state"]
  readonly attention: ReadonlyArray<KseiAttention>
  // What the next runs are expected to settle.
  readonly waiting: {
    readonly inProgress: ReadonlyArray<KseiRunInProgress>
    // The Securities holdings months stale or not parsed yet, YYYY-MM, oldest
    // first.
    readonly toParse: ReadonlyArray<string>
  }
  // The newest month, YYYY-MM, with both its reports held and its holdings
  // parsed: null before any.
  readonly newest: string | null
  // The month after it, YYYY-MM, and its reports' deadline, an ISO instant:
  // null once that is past.
  readonly due: { readonly month: string; readonly deadline: string } | null
}

/** What the status is judged from. */
export interface KseiFacts {
  readonly archiveRuns: LastRuns<KseiRunResult>
  readonly parseRuns: LastRuns<ParseRunResult>
  readonly coverage: KseiCoverage
  // Archived reports, each period end of a kind counted once.
  readonly reports: number
  readonly now: DateTime.Utc
}

// The last finished run, when it needs attention.
const problemOf = Effect.fnUntraced(function* <
  Run extends KseiRunResult | ParseRunResult,
>({ last, lastFinished }: LastRuns<Run>) {
  return lastFinished === undefined ||
    lastFinished.result.outcome === "complete"
    ? []
    : [{ run: lastFinished.result, rerunning: last?.inProgress ?? false }]
})

const runsInProgress = Effect.fnUntraced(function* ({
  archiveRuns: { last: archive },
  parseRuns: { last: parse },
}: KseiFacts): Effect.fn.Return<ReadonlyArray<KseiRunInProgress>> {
  return [
    ...(archive?.inProgress
      ? ([
          archive.result.trigger === "deep" ? "deep-backfill" : "archive-run",
        ] as const)
      : []),
    ...(parse?.inProgress ? (["parse-run"] as const) : []),
  ]
})

const isSettled = ({ kinds }: CoverageMonth) =>
  Effect.succeed(
    "versions" in kinds["securities-statistics"] &&
      kinds["securities-holdings"].state === "parsed"
  )

const dueAfter = Effect.fnUntraced(function* (
  newest: string | null,
  now: DateTime.Utc
) {
  if (newest === null) return null
  const month = DateTime.formatIso(
    DateTime.add(DateTime.makeUnsafe(`${newest}-01T00:00:00Z`), { months: 1 })
  ).slice(0, 7)
  const deadline = yield* kseiDeadline(month)
  return Date.parse(deadline) > DateTime.toEpochMillis(now)
    ? { month, deadline }
    : null
})

export const kseiArchiveStatus = Effect.fnUntraced(function* (
  facts: KseiFacts
): Effect.fn.Return<KseiArchiveStatus> {
  const { archiveRuns, parseRuns, coverage, reports, now } = facts
  const attention: ReadonlyArray<KseiAttention> = [
    ...(yield* problemOf(archiveRuns)).map((problem) => ({
      _tag: "ArchiveRun" as const,
      ...problem,
    })),
    ...(yield* problemOf(parseRuns)).map((problem) => ({
      _tag: "ParseRun" as const,
      ...problem,
    })),
  ]
  const inProgress = yield* runsInProgress(facts)
  const months = coverage.years
    .flatMap((year) => year.months)
    .filter((month) => month !== null)
  const toParse = months
    .filter(({ kinds: { "securities-holdings": holdings } }) =>
      ["stale", "not-parsed"].includes(holdings.state)
    )
    .map(({ month }) => month)
  const newest = (yield* Effect.filter(months, isSettled)).at(-1)?.month ?? null
  return {
    state:
      reports === 0
        ? "nothing-archived"
        : attention.length > 0
          ? "needs-attention"
          : inProgress.length > 0 || toParse.length > 0
            ? "waiting"
            : "current",
    attention,
    waiting: { inProgress, toParse },
    newest,
    due: yield* dueAfter(newest, now),
  }
})
