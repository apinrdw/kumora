// The Archive status (GLOSSARY.md) and what asks for an admin, judged from
// what the admin page read, so it can't disagree with the page. A job is
// judged by its last finished run, so a problem stays listed while its rerun
// is in progress. Spec apinrdw/kumora#824, "Archive status".
import { Effect } from "effect"

import type { LastSectorRun } from "../admin/sectors.ts"
import type { LastRuns } from "../archive/runs.ts"
import type { ParseCoverageMonth } from "../holdings/parse-coverage.ts"
import type { ParseRunResult } from "../holdings/parse-run-result.ts"
import type { RecordedSectorRun } from "../sectors/sync.ts"
import { PARSED_KINDS, type ParsedKind } from "./kind.ts"
import type { ArchiveRunResult } from "./run-result.ts"

/** A job whose runs ArchiveDb records: the archive run, or a kind's parse
 * run. */
export type RunJob = "archive" | ParsedKind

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
  // The last sector run failed or kept the old table.
  | {
      readonly _tag: "Sectors"
      readonly run: Exclude<RecordedSectorRun, { readonly _tag: "Replaced" }>
      // An ISO instant.
      readonly ranAt: string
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
}

/** What the status is judged from. */
export interface ArchiveFacts {
  readonly archiveRuns: LastRuns<ArchiveRunResult>
  readonly kinds: {
    readonly [Kind in ParsedKind]: {
      readonly runs: LastRuns<ParseRunResult>
      // Its parse coverage's cells, null where it holds no report.
      readonly cells: ReadonlyArray<Pick<ParseCoverageMonth, "state"> | null>
    }
  }
  readonly lastSectorRun: LastSectorRun | null
  // Archived reports, each version counted.
  readonly reports: number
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

const sectorAttention = Effect.fnUntraced(function* (
  last: LastSectorRun | null
): Effect.fn.Return<ReadonlyArray<Attention>> {
  return last === null || last.run._tag === "Replaced"
    ? []
    : [{ _tag: "Sectors", run: last.run, ranAt: last.ranAt }]
})

export const archiveStatus = Effect.fnUntraced(function* (
  facts: ArchiveFacts
): Effect.fn.Return<ArchiveStatus> {
  const { archiveRuns, kinds, lastSectorRun, reports } = facts
  const attention = [
    ...(yield* archiveAttention(archiveRuns)),
    ...(yield* Effect.forEach(PARSED_KINDS, (kind) =>
      parseAttention(kind, kinds[kind].runs)
    )).flat(),
    ...(yield* sectorAttention(lastSectorRun)),
  ]
  const inProgress: ReadonlyArray<RunJob> = [
    ...(archiveRuns.last?.inProgress ? (["archive"] as const) : []),
    ...PARSED_KINDS.filter((kind) => kinds[kind].runs.last?.inProgress),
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
  }
})
