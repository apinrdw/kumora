// The Disclosure status (GLOSSARY.md) and what asks for an admin, judged from
// what the admin page read, so it can't disagree with the page. Spec
// apinrdw/kumora#854, "Disclosure status".
import type { WibDate } from "@workspace/relay"
import { DateTime, Duration, Effect } from "effect"

import type { ArchiveState } from "../archive/archive-status.ts"
import type { RunOutcome } from "../archive/run.ts"
import type { LastRuns } from "../archive/runs.ts"
import { missedRun, type MissedRunTimes } from "../archive/missed-runs.ts"
import type {
  OwnershipChangeResult,
  OwnershipChangeSummary,
} from "../ownership-changes/run-result.ts"
import type { RegisterReportResult } from "../register-reports/run-result.ts"
import { PARSE_CRON } from "../shareholding/schedule.ts"
import {
  isNewlyUnavailable,
  type UnavailableAttachment,
  type UnavailableAttachments,
} from "./disclosure-index.ts"
import {
  type DisclosureRunResult,
  type DisclosureRunSummary,
  isBudgetSpent,
} from "./run-result.ts"
import { nextDisclosureRun } from "./schedule.ts"
import type { StuckAttachment, StuckDay } from "./stuck.ts"

// How long Production goes without a run that read IDX's recent lists.
const UNREAD_AFTER = Duration.hours(1)

// How long ownership-change parse runs go on finding Workers AI refusing,
// with no answer between, before an admin is asked: the hour UNREAD_AFTER
// gives IDX. Runs are daily, so one run's outage, minutes long, never asks;
// a missing binding or a lasting outage asks at the next run that still
// finds it, the next day's or an admin's an hour on.
const REFUSING_AFTER = UNREAD_AFTER

/** One problem. Its wording is the page's (needs-attention.tsx). */
export type DisclosureAttention =
  // Production: no run has read IDX's recent lists for UNREAD_AFTER.
  | {
      readonly _tag: "Unread"
      // An ISO instant: the end of the last run that read them, null when no
      // run of the recent days did.
      readonly since: string | null
      // The runs that failed since, and the last's error if it is one of them.
      readonly failed: number
      readonly error: string | null
    }
  // Another stage: the last finished run failed.
  | {
      readonly _tag: "RunFailed"
      readonly startedAt: string
      readonly error: string | null
    }
  // What is stuck of one day, and the first of its attachments.
  | ({
      readonly _tag: "StuckDay"
      readonly paths: ReadonlyArray<StuckAttachment>
    } & StuckDay)
  | {
      readonly _tag: "Unavailable"
      readonly attachment: UnavailableAttachment
    }
  // The last finished run skipped listing entries.
  | {
      readonly _tag: "SkippedEntries"
      readonly startedAt: string
      readonly total: number
      // Why the first of them were.
      readonly skipped: ReadonlyArray<string>
    }

  // The last finished register-report parse run failed or was partial.
  | {
      readonly _tag: "RegisterReports"
      readonly run: RegisterReportResult
      readonly rerunning: boolean
    }
  // The schedule should have started a register-report parse run and didn't.
  // No recorded one is in progress.
  | ({ readonly _tag: "MissedParse" } & MissedRunTimes)
  // Ownership-change parse runs have left changes waiting for REFUSING_AFTER
  // or longer as Workers AI refused, with no Workers AI answer since: Workers
  // AI down or refusing. A stage without the binding, or a store down, never
  // counts.
  | {
      readonly _tag: "WorkersAiRefusing"
      // An ISO instant: the start of the first of those runs, or Workers AI's
      // last answer when that came later.
      readonly since: string
      // How many runs finished so.
      readonly runs: number
      // Why Workers AI last refused the last of them.
      readonly error: string | null
    }

export interface DisclosureStatus {
  readonly state: ArchiveState
  readonly attention: ReadonlyArray<DisclosureAttention>
  // How many attachments became unavailable in the last 7 days: `attention`
  // has the newest of them.
  readonly newlyUnavailable: number
  // What the next runs are expected to settle.
  readonly waiting: {
    // Of the recent days.
    readonly attachments: number
    // Older days not complete.
    readonly backfillLeft: number
    // Disclosures categorized by older rules than the current ones.
    readonly olderRules: number
    // Whether the last finished run failed.
    readonly failed: boolean
  }
  readonly runs: {
    // When the run in progress started, an ISO instant.
    readonly running: string | null
    readonly last: {
      // ISO instants; a run that died has no finish.
      readonly startedAt: string
      readonly finishedAt: string | null
      readonly outcome: RunOutcome
      readonly budgetSpent: boolean
    } | null
  }
  // When the schedule next starts a run, an ISO instant. Null on a stage that
  // runs no schedule.
  readonly schedule: { readonly nextRun: string } | null
}

/** What the status is judged from. */
export interface DisclosureFacts {
  readonly runs: LastRuns<DisclosureRunResult>
  // Newest first.
  readonly recentRuns: ReadonlyArray<DisclosureRunSummary>
  // The oldest day the archive holds a disclosure of.
  readonly earliestDay: WibDate | null
  // The recent days' attachments waiting.
  readonly recentWaiting: number
  readonly backfillLeft: number
  // The disclosures on older category rules, which runs decide again.
  readonly olderRules: number
  readonly stuck: ReadonlyArray<StuckDay>
  readonly stuckPaths: ReadonlyArray<StuckAttachment>
  readonly unavailable: UnavailableAttachments
  readonly registerReportRuns: LastRuns<RegisterReportResult>
  // Whether parsing register reports is on (parsed-categories.ts).
  readonly registerReportsParsing: boolean
  readonly ownershipChangeRuns: LastRuns<OwnershipChangeResult>
  // Newest first.
  readonly recentOwnershipChangeRuns: ReadonlyArray<OwnershipChangeSummary>
  readonly ownershipChangesParsing: boolean
  // When Workers AI last answered, an ISO instant; null when it never did.
  readonly workersAiAnsweredAt: string | null
  readonly now: DateTime.Utc
  // Whether this stage runs the schedule (../stage.ts).
  readonly runsSchedule: boolean
}

// Whether `instant` is `span` old or older.
const isPast = Effect.fnUntraced(function* (
  instant: string,
  span: Duration.Duration,
  now: DateTime.Utc
) {
  return (
    DateTime.toEpochMillis(now) - Date.parse(instant) >= Duration.toMillis(span)
  )
})

// A complete or a partial run read the lists: a run that can't read a recent
// day's fails. Where no run ever started, nothing was missed.
const unreadAttention = Effect.fnUntraced(function* ({
  runs: { last, lastFinished },
  recentRuns,
  now,
}: DisclosureFacts): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  if (last === undefined) return []
  const reader = recentRuns.findIndex(
    ({ outcome }) => outcome === "complete" || outcome === "partial"
  )
  const since = recentRuns[reader]?.finishedAt ?? null
  if (
    lastFinished === undefined ||
    (since !== null && !(yield* isPast(since, UNREAD_AFTER, now)))
  )
    return []
  return [
    {
      _tag: "Unread",
      since,
      failed: recentRuns
        .slice(0, reader === -1 ? undefined : reader)
        .filter(({ outcome }) => outcome === "failed").length,
      error:
        lastFinished.result.outcome === "failed"
          ? lastFinished.result.error
          : null,
    },
  ]
})

const runAttention = Effect.fnUntraced(function* (
  facts: DisclosureFacts
): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  if (facts.runsSchedule) return yield* unreadAttention(facts)
  const finished = facts.runs.lastFinished?.result
  return finished?.outcome !== "failed"
    ? []
    : [
        {
          _tag: "RunFailed",
          startedAt: finished.startedAt,
          error: finished.error,
        },
      ]
})

const skippedAttention = Effect.fnUntraced(function* (
  finished: DisclosureRunResult | undefined
): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  return finished === undefined || finished.entriesSkipped === 0
    ? []
    : [
        {
          _tag: "SkippedEntries",
          startedAt: finished.startedAt,
          total: finished.entriesSkipped,
          skipped: finished.skipped,
        },
      ]
})

// Nothing while parsing register reports is off: no run is due, and Parse now
// is refused.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
const registerReportAttention = Effect.fnUntraced(function* ({
  registerReportRuns: { last, lastFinished },
  registerReportsParsing,
  now,
  runsSchedule,
}: DisclosureFacts): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  if (!registerReportsParsing) return []
  const run = lastFinished?.result
  // Where none ever started, none was missed, as unreadAttention judges.
  const missed =
    runsSchedule && last !== undefined
      ? yield* missedRun(
          PARSE_CRON,
          {
            startedAt: last.result.startedAt,
            finishedAt: last.result.finishedAt,
            inProgress: last.inProgress,
          },
          DateTime.toDateUtc(now)
        )
      : null
  return [
    ...(run === undefined || run.outcome === "complete"
      ? []
      : [
          {
            _tag: "RegisterReports",
            run,
            rerunning: last?.inProgress ?? false,
          } as const,
        ]),
    ...(missed === null ? [] : [{ _tag: "MissedParse", ...missed } as const]),
  ]
})

// The finished ownership-change runs that each left changes waiting as
// Workers AI refused, from the last finished one back.
const refusedRuns = Effect.fnUntraced(function* (
  recent: DisclosureFacts["recentOwnershipChangeRuns"]
) {
  const finished = recent.filter(({ outcome }) => outcome !== "running")
  const end = finished.findIndex(({ changesRefused }) => changesRefused === 0)
  return finished.slice(0, end === -1 ? undefined : end)
})

// Since the first refused run started, or Workers AI last answered after it.
const refusingSince = Effect.fnUntraced(function* (
  firstStartedAt: string,
  answeredAt: string | null
) {
  return answeredAt !== null &&
    Date.parse(answeredAt) > Date.parse(firstStartedAt)
    ? answeredAt
    : firstStartedAt
})

// Judged over the refused runs, and only while parsing ownership changes is
// on: a run off can't refuse.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
const workersAiRefusingAttention = Effect.fnUntraced(function* ({
  ownershipChangeRuns: { lastFinished },
  recentOwnershipChangeRuns,
  ownershipChangesParsing,
  workersAiAnsweredAt,
}: DisclosureFacts): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  const refused = yield* refusedRuns(recentOwnershipChangeRuns)
  const [last] = refused
  const first = refused.at(-1)
  if (!ownershipChangesParsing || last?.finishedAt == null || !first) return []
  const since = yield* refusingSince(first.startedAt, workersAiAnsweredAt)
  if (
    Date.parse(last.finishedAt) - Date.parse(since) <
    Duration.toMillis(REFUSING_AFTER)
  )
    return []
  return [
    {
      _tag: "WorkersAiRefusing",
      since,
      runs: refused.length,
      error:
        lastFinished?.result.id === last.id
          ? lastFinished.result.refusalError
          : null,
    },
  ]
})

const attentionOf = Effect.fnUntraced(function* (
  facts: DisclosureFacts
): Effect.fn.Return<ReadonlyArray<DisclosureAttention>> {
  const { runs, stuck, stuckPaths, unavailable, now } = facts
  const newly = yield* Effect.filter(unavailable.attachments, (attachment) =>
    isNewlyUnavailable(attachment, now)
  )
  return [
    ...(yield* runAttention(facts)),
    ...stuck.map((each) => ({
      _tag: "StuckDay" as const,
      ...each,
      paths: stuckPaths.filter(({ day }) => day === each.day),
    })),
    ...newly.map((attachment) => ({
      _tag: "Unavailable" as const,
      attachment,
    })),
    ...(yield* skippedAttention(runs.lastFinished?.result)),
    ...(yield* registerReportAttention(facts)),
    ...(yield* workersAiRefusingAttention(facts)),
  ]
})

const runsOf = Effect.fnUntraced(function* ({
  last,
  lastFinished,
}: DisclosureFacts["runs"]): Effect.fn.Return<DisclosureStatus["runs"]> {
  const finished = lastFinished?.result
  return {
    running: last?.inProgress ? last.result.startedAt : null,
    last:
      finished === undefined
        ? null
        : {
            startedAt: finished.startedAt,
            finishedAt: finished.finishedAt,
            outcome: finished.outcome,
            budgetSpent: yield* isBudgetSpent({
              outcome: finished.outcome,
              entriesSkipped: finished.entriesSkipped,
              notStoredCount: finished.notStored.length,
              unlistedCount: finished.unlistedDays.length,
            }),
          },
  }
})

/** The status. A run in progress changes nothing: one starts every 15
 * minutes, so its record only says when it started. */
export const disclosureStatus = Effect.fnUntraced(function* (
  facts: DisclosureFacts
): Effect.fn.Return<DisclosureStatus> {
  const { runs, recentWaiting, backfillLeft, olderRules, now } = facts
  const attention = yield* attentionOf(facts)
  const failed = runs.lastFinished?.result.outcome === "failed"
  return {
    state:
      facts.earliestDay === null
        ? "nothing-archived"
        : attention.length > 0
          ? "needs-attention"
          : recentWaiting > 0 || backfillLeft > 0 || olderRules > 0 || failed
            ? "waiting"
            : "current",
    attention,
    newlyUnavailable: facts.unavailable.newly,
    // Decision: a disclosure category is decided from its listing alone
    // (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)
    waiting: {
      attachments: recentWaiting,
      backfillLeft,
      olderRules,
      failed,
    },
    runs: yield* runsOf(runs),
    schedule: facts.runsSchedule
      ? {
          nextRun: (yield* nextDisclosureRun(
            DateTime.toDateUtc(now)
          )).toISOString(),
        }
      : null,
  }
})
