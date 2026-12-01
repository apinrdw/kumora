// The Archive status (GLOSSARY.md) and what asks for an admin, judged from
// what the admin page read, so it can't disagree with the page. A job is
// judged by its last finished run, so a problem stays listed while its rerun
// is in progress. Spec apinrdw/kumora#824, "Archive status".
import { DateTime, Effect } from "effect"

import type { LastSectorRun } from "../admin/sectors.ts"
import type { LastRuns } from "../archive/runs.ts"
import type {
  AbsentReport,
  ParseCoverageState,
} from "../holdings/parse-coverage.ts"
import type { ParseRunResult } from "../holdings/parse-run-result.ts"
import type { ProfileSnapshotResult } from "../profile-snapshots/run-result.ts"
import { PROFILE_SNAPSHOT_CRON } from "../profile-snapshots/schedule.ts"
import { SECTOR_CRON } from "../sectors/schedule.ts"
import type { RecordedSectorRun } from "../sectors/sync.ts"
import { PARSED_KINDS, type ParsedKind } from "./kind.ts"
import { type LastRun, missedRun, type MissedRunTimes } from "./missed-runs.ts"
import type { ArchiveRunResult } from "./run-result.ts"
import { ARCHIVE_CRON, nextParseRun, PARSE_CRON } from "./schedule.ts"

/** A job whose runs ArchiveDb records: the archive run, the profile snapshot
 * run, or a kind's parse run. */
export type RunJob = "archive" | "profile-snapshot" | ParsedKind

/** A job a cron starts. */
export type ScheduledJob = RunJob | "sectors"

/** A report the archive should hold since its deadline (GLOSSARY.md). */
export interface LateReport {
  // Its trading day, YYYY-MM-DD, or a monthly kind's month, YYYY-MM.
  readonly date: string
  // An ISO instant.
  readonly deadline: string
}

/** One problem. Its wording is the page's (needs-attention.tsx). */
export type Attention =
  // The last finished archive run failed or was partial.
  | {
      readonly _tag: "ArchiveRun"
      readonly run: ArchiveRunResult
      readonly rerunning: boolean
    }
  // The last finished archive run archived reports under `other`.
  | {
      readonly _tag: "UnknownKind"
      readonly startedAt: string
      readonly reports: ArchiveRunResult["other"]
    }
  // A kind's last finished parse run failed or was partial.
  | {
      readonly _tag: "ParseRun"
      readonly kind: ParsedKind
      readonly run: ParseRunResult
      readonly rerunning: boolean
    }
  // The last finished profile snapshot run failed or was partial.
  | {
      readonly _tag: "ProfileSnapshot"
      readonly run: ProfileSnapshotResult
      readonly rerunning: boolean
    }
  // The last sector run failed or kept the old table.
  | {
      readonly _tag: "Sectors"
      readonly run: Exclude<RecordedSectorRun, { readonly _tag: "Replaced" }>
      // An ISO instant.
      readonly ranAt: string
    }
  // The schedule should have started a run of the job and didn't. No recorded
  // run of it is in progress.
  | ({
      readonly _tag: "MissedRun"
      readonly job: ScheduledJob
    } & MissedRunTimes)
  // Late reports of a kind, the newest first.
  | {
      readonly _tag: "LateReports"
      readonly kind: ParsedKind
      readonly reports: ReadonlyArray<LateReport>
    }

export interface ArchiveStatus {
  readonly state: "nothing-archived" | "needs-attention" | "waiting" | "current"
  readonly attention: ReadonlyArray<Attention>
  // What the next runs are expected to settle.
  readonly waiting: {
    readonly inProgress: ReadonlyArray<RunJob>
    // The kinds with dates stale or not parsed yet, and how many.
    readonly toParse: ReadonlyArray<{
      readonly kind: ParsedKind
      readonly dates: number
    }>
  }
  // When the schedule next parses, an ISO instant. Null on a stage that runs
  // no schedule.
  readonly schedule: { readonly nextParseRun: string } | null
}

/** What the status is judged from. */
export interface ArchiveFacts {
  readonly archiveRuns: LastRuns<ArchiveRunResult>
  readonly kinds: {
    readonly [Kind in ParsedKind]: {
      readonly runs: LastRuns<ParseRunResult>
      // Its parse coverage's cells, its missing and late reports' among them.
      readonly cells: ReadonlyArray<
        AbsentReport | { readonly state: ParseCoverageState } | null
      >
    }
  }
  readonly profileSnapshots: LastRuns<ProfileSnapshotResult>
  readonly lastSectorRun: LastSectorRun | null
  // Archived reports, each version counted.
  readonly reports: number
  readonly now: DateTime.Utc
  // Whether this stage runs the schedule (../stage.ts). Where it doesn't, no
  // run is missed.
  readonly runsSchedule: boolean
}

const archiveAttention = Effect.fnUntraced(function* ({
  last,
  lastFinished,
}: ArchiveFacts["archiveRuns"]): Effect.fn.Return<ReadonlyArray<Attention>> {
  if (lastFinished === undefined) return []
  const run = lastFinished.result
  return [
    ...(run.outcome === "complete"
      ? []
      : [
          {
            _tag: "ArchiveRun",
            run,
            rerunning: last?.inProgress ?? false,
          } as const,
        ]),
    ...(run.other.length === 0
      ? []
      : [
          {
            _tag: "UnknownKind",
            startedAt: run.startedAt,
            reports: run.other,
          } as const,
        ]),
  ]
})

const parseAttention = Effect.fnUntraced(function* (
  kind: ParsedKind,
  { last, lastFinished }: LastRuns<ParseRunResult>
): Effect.fn.Return<ReadonlyArray<Attention>> {
  if (lastFinished === undefined || lastFinished.result.outcome === "complete")
    return []
  return [
    {
      _tag: "ParseRun",
      kind,
      run: lastFinished.result,
      rerunning: last?.inProgress ?? false,
    },
  ]
})

const profileSnapshotAttention = Effect.fnUntraced(function* ({
  last,
  lastFinished,
}: ArchiveFacts["profileSnapshots"]): Effect.fn.Return<
  ReadonlyArray<Attention>
> {
  if (lastFinished === undefined || lastFinished.result.outcome === "complete")
    return []
  return [
    {
      _tag: "ProfileSnapshot",
      run: lastFinished.result,
      rerunning: last?.inProgress ?? false,
    },
  ]
})

const sectorAttention = Effect.fnUntraced(function* (
  last: LastSectorRun | null
): Effect.fn.Return<ReadonlyArray<Attention>> {
  return last === null || last.run._tag === "Replaced"
    ? []
    : [{ _tag: "Sectors", run: last.run, ranAt: last.ranAt }]
})

const lastRunOf = Effect.fnUntraced(function* ({
  last,
}: LastRuns<
  ArchiveRunResult | ParseRunResult | ProfileSnapshotResult
>): Effect.fn.Return<LastRun | null> {
  if (last === undefined) return null
  const { startedAt, finishedAt } = last.result
  return { startedAt, finishedAt, inProgress: last.inProgress }
})

const missedAttention = Effect.fnUntraced(function* (
  { now, runsSchedule }: ArchiveFacts,
  job: ScheduledJob,
  cron: string,
  last: LastRun | null
): Effect.fn.Return<ReadonlyArray<Attention>> {
  if (!runsSchedule) return []
  const times = yield* missedRun(cron, last, DateTime.toDateUtc(now))
  return times === null ? [] : [{ _tag: "MissedRun", job, ...times }]
})

const lateAttention = Effect.fnUntraced(function* (
  kind: ParsedKind,
  cells: ArchiveFacts["kinds"][ParsedKind]["cells"]
): Effect.fn.Return<ReadonlyArray<Attention>> {
  const reports = cells
    .flatMap((cell) =>
      cell?.state === "missing" && cell.late && cell.deadline !== null
        ? [{ date: cell.date, deadline: cell.deadline }]
        : []
    )
    .reverse()
  return reports.length === 0 ? [] : [{ _tag: "LateReports", kind, reports }]
})

const scheduleOf = Effect.fnUntraced(function* ({
  now,
  runsSchedule,
}: ArchiveFacts): Effect.fn.Return<ArchiveStatus["schedule"]> {
  if (!runsSchedule) return null
  const next = yield* nextParseRun(DateTime.toDateUtc(now))
  return { nextParseRun: next.toISOString() }
})

export const archiveStatus = Effect.fnUntraced(function* (
  facts: ArchiveFacts
): Effect.fn.Return<ArchiveStatus> {
  const { archiveRuns, kinds, profileSnapshots, lastSectorRun, reports } = facts
  const attention = [
    ...(yield* archiveAttention(archiveRuns)),
    ...(yield* missedAttention(
      facts,
      "archive",
      ARCHIVE_CRON,
      yield* lastRunOf(archiveRuns)
    )),
    ...(yield* Effect.forEach(PARSED_KINDS, (kind) =>
      Effect.all([
        parseAttention(kind, kinds[kind].runs),
        Effect.flatMap(lastRunOf(kinds[kind].runs), (last) =>
          missedAttention(facts, kind, PARSE_CRON, last)
        ),
        lateAttention(kind, kinds[kind].cells),
      ])
    )).flat(2),
    ...(yield* profileSnapshotAttention(profileSnapshots)),
    ...(yield* missedAttention(
      facts,
      "profile-snapshot",
      PROFILE_SNAPSHOT_CRON,
      yield* lastRunOf(profileSnapshots)
    )),
    ...(yield* sectorAttention(lastSectorRun)),
    ...(yield* missedAttention(
      facts,
      "sectors",
      SECTOR_CRON,
      // Its start is all that is recorded.
      lastSectorRun === null
        ? null
        : {
            startedAt: lastSectorRun.ranAt,
            finishedAt: lastSectorRun.ranAt,
            inProgress: false,
          }
    )),
  ]
  const inProgress: ReadonlyArray<RunJob> = [
    ...(archiveRuns.last?.inProgress ? (["archive"] as const) : []),
    ...PARSED_KINDS.filter((kind) => kinds[kind].runs.last?.inProgress),
    ...(profileSnapshots.last?.inProgress
      ? (["profile-snapshot"] as const)
      : []),
  ]
  const toParse = PARSED_KINDS.map((kind) => ({
    kind,
    dates: kinds[kind].cells.filter(
      (cell) => cell?.state === "stale" || cell?.state === "not-parsed"
    ).length,
  })).filter(({ dates }) => dates > 0)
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
    schedule: yield* scheduleOf(facts),
  }
})
