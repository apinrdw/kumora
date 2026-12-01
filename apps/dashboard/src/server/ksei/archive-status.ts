// The KSEI archive status (GLOSSARY.md) and what asks for an admin, judged
// from what the admin page read, so it can't disagree with the page. A job is
// judged by its last finished run, so a problem stays listed while its rerun
// is in progress. Spec apinrdw/kumora#836, "KSEI archive status".
import { DateTime, Effect } from "effect"

import {
  type LastRun,
  missedRun,
  type MissedRunTimes,
} from "../archive/missed-runs.ts"
import type { LastRuns } from "../archive/runs.ts"
import type { ParseRunResult } from "../holdings/parse-run-result.ts"
import type { ArchiveStatus } from "../shareholding/archive-status.ts"
import type { CoverageMonth, KseiCoverage } from "./coverage.ts"
import { KseiReportKind } from "./kind.ts"
import type { KseiRunResult } from "./run-result.ts"
import {
  KSEI_CRON,
  KSEI_PARSE_CRON,
  kseiDeadline,
  nextKseiParseRun,
  type ScheduledKseiRun,
} from "./schedule.ts"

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
  // The schedule should have started a run of the job and didn't.
  | ({
      readonly _tag: "MissedRun"
      readonly job: ScheduledKseiRun["job"]
    } & MissedRunTimes)
  // The kind's late KSEI reports.
  | {
      readonly _tag: "LateReports"
      readonly kind: KseiReportKind
      // Newest first.
      readonly months: ReadonlyArray<{
        // YYYY-MM.
        readonly month: string
        // An ISO instant.
        readonly deadline: string
      }>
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
  readonly schedule: ArchiveStatus["schedule"]
}

/** What the status is judged from. */
export interface KseiFacts {
  readonly archiveRuns: LastRuns<KseiRunResult>
  readonly parseRuns: LastRuns<ParseRunResult>
  readonly coverage: KseiCoverage
  // Archived reports, each period end of a kind counted once.
  readonly reports: number
  readonly now: DateTime.Utc
  // Whether this stage runs the schedule (../stage.ts). Where it doesn't, no
  // run is missed.
  readonly runsSchedule: boolean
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

const lastRunOf = Effect.fnUntraced(function* ({
  last,
}: LastRuns<KseiRunResult | ParseRunResult>): Effect.fn.Return<LastRun | null> {
  if (last === undefined) return null
  const { startedAt, finishedAt } = last.result
  return { startedAt, finishedAt, inProgress: last.inProgress }
})

// The scheduled run `job` missed, judged by its last run.
const missedOf = Effect.fnUntraced(function* (
  { now, runsSchedule }: KseiFacts,
  job: ScheduledKseiRun["job"],
  cron: string,
  runs: LastRuns<KseiRunResult | ParseRunResult>
): Effect.fn.Return<ReadonlyArray<KseiAttention>> {
  if (!runsSchedule) return []
  const times = yield* missedRun(
    cron,
    yield* lastRunOf(runs),
    DateTime.toDateUtc(now)
  )
  return times === null ? [] : [{ _tag: "MissedRun", job, ...times }]
})

const lateOf = Effect.fnUntraced(function* (
  kind: KseiReportKind,
  months: ReadonlyArray<CoverageMonth>
): Effect.fn.Return<ReadonlyArray<KseiAttention>> {
  const late = months
    .flatMap(({ month, kinds: { [kind]: of } }) =>
      of.state === "late" ? [{ month, deadline: of.deadline }] : []
    )
    .reverse()
  return late.length === 0 ? [] : [{ _tag: "LateReports", kind, months: late }]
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

const scheduleOf = Effect.fnUntraced(function* ({
  now,
  runsSchedule,
}: KseiFacts): Effect.fn.Return<KseiArchiveStatus["schedule"]> {
  if (!runsSchedule) return null
  const next = yield* nextKseiParseRun(DateTime.toDateUtc(now))
  return { nextParseRun: next.toISOString() }
})

export const kseiArchiveStatus = Effect.fnUntraced(function* (
  facts: KseiFacts
): Effect.fn.Return<KseiArchiveStatus> {
  const { archiveRuns, parseRuns, coverage, reports, now } = facts
  const months = coverage.years
    .flatMap((year) => year.months)
    .filter((month) => month !== null)
  const attention: ReadonlyArray<KseiAttention> = [
    ...(yield* problemOf(archiveRuns)).map((problem) => ({
      _tag: "ArchiveRun" as const,
      ...problem,
    })),
    ...(yield* missedOf(facts, "archive", KSEI_CRON, archiveRuns)),
    ...(yield* problemOf(parseRuns)).map((problem) => ({
      _tag: "ParseRun" as const,
      ...problem,
    })),
    ...(yield* missedOf(facts, "parse", KSEI_PARSE_CRON, parseRuns)),
    ...(yield* Effect.forEach(KseiReportKind.literals, (kind) =>
      lateOf(kind, months)
    )).flat(),
  ]
  const inProgress = yield* runsInProgress(facts)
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
    schedule: yield* scheduleOf(facts),
  }
})
