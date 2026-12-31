// One kind of parse run on the shared run machinery (../archive/): its run
// itself, `reconcile`, one `parse:<date>` step per month to parse
// (parse-steps.ts), what it derives from them if anything, then `summary`; its runs in ArchiveDb; its starts and
// its last run. Each kind has its own Workflow, which it names by its own
// service and the machinery uses as its ArchiveWorkflow, so one layer can
// hold an archive's run Workflow and its parse runs' Workflows. Each kind's
// runs are apart from another's: their own records and their own one run in
// progress. Spec apinrdw/kumora#363, "KSEI parse run", and #402, "Parse
// runs".
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { type Context, DateTime, Effect } from "effect"

import type { ArchiveDb } from "../archive/archive-db.ts"
import type { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import { recentRunsRead } from "../archive/history.ts"
import {
  type ArchiveSource,
  dailyRunIdAt,
  type Run,
  type RunArchive,
  type RunId,
  type RunKind,
  runError,
} from "../archive/run.ts"
import {
  bothReads,
  mapRead,
  type PageRead,
  type Rows,
} from "../archive/page-read.ts"
import {
  lastRecordedRead,
  lastRunsRead,
  runRead,
  scheduledRun,
  startRunOf,
} from "../archive/runs.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import type { NewestVersion } from "../archive/report-index.ts"
import { type ArchiveWorkflow, onWorkflow } from "../archive/workflow.ts"
import type { HoldingsDb } from "./db.ts"
import { stocksParsed } from "./months-to-parse.ts"
import { parseCoverageCells } from "./parse-coverage.ts"
import {
  ParseRunResult,
  ParseRunSummary,
  ParseTrigger,
  runningParseResult,
} from "./parse-run-result.ts"
import {
  type Derived,
  deriveDates,
  type MonthSource,
  type Parses,
  parseMonths,
  withOthers,
} from "./parse-steps.ts"

type ParseRun = Run<ParseTrigger>

// The cutover import brings along each trigger's last finished run, however
// old, so the newest of them, which the parse coverage reads, is in ArchiveDb.
const finished = (run: ParseRunResult) => run.outcome !== "running"
const FINISHED = { cron: finished, admin: finished } satisfies Record<
  ParseTrigger,
  typeof finished
>

// A kind's Workflow, as its own service.
type ParseWorkflow<Self> = Context.Key<
  Self,
  Context.Service.Shape<typeof ArchiveWorkflow>
>

// A plain function, not an Effect: each kind calls it once at
// module load, and it only returns the kind's run, last run and starts as
// Effects, doing no work and never failing. As an Effect, each caller would
// only Effect.runSync it at module load, the reason CODING_STANDARDS spares
// a Layer's `make`.
export const parseRunsOf = <Self, R = never>(kind: {
  // How a log line names one of its runs, as "KSEI parse run".
  readonly runName: string
  readonly archive: RunArchive
  readonly runKind: RunKind
  // Where its run records and latest pointer lived in its archive's bucket,
  // for the cutover import.
  readonly runsPrefix: string
  readonly months: MonthSource<R>
  // Each archived date, oldest first, with its newest version's SHA-256,
  // from the report index: what the parse coverage reads in place of a
  // listing of the months' prefix.
  readonly newestVersions: PageRead<ReadonlyArray<NewestVersion>>
  readonly workflow: ParseWorkflow<Self>
  // What it derives from its parsed holdings once they are parsed, if
  // anything.
  readonly derived?: Derived
}) => {
  const source = {
    runName: kind.runName,
    archive: kind.archive,
    runKind: kind.runKind,
    runsPrefix: kind.runsPrefix,
    triggers: ParseTrigger.literals,
    runIdAt: dailyRunIdAt,
    result: ParseRunResult,
    summary: ParseRunSummary,
    summaryCounts: { parseFailureCount: "parseFailures" },
    readersPastRetention: FINISHED,
    running: runningParseResult,
  } satisfies ArchiveSource<ParseTrigger, ParseRunSummary, ParseRunResult>

  const onOwnWorkflow = onWorkflow(kind.workflow)

  const finishedResult = Effect.fnUntraced(function* (run: ParseRun) {
    return {
      ...(yield* runningParseResult(run)),
      finishedAt: DateTime.formatIso(yield* DateTime.now),
    }
  })

  const summary = Effect.fnUntraced(function* (
    run: ParseRun,
    { monthsParsed, parseFailures }: Parses
  ) {
    const result = ParseRunResult.make({
      ...(yield* finishedResult(run)),
      outcome: parseFailures.length === 0 ? "complete" : "partial",
      monthsParsed,
      parseFailures,
    })
    yield* writeRunRow(source, result)
    return result
  })

  // A `reconcile` step failed: the run is failed with its message, and keeps
  // what it parsed before, nothing when the parse's own `reconcile` failed.
  const recordFailure = Effect.fnUntraced(function* (
    run: ParseRun,
    error: string,
    { monthsParsed, parseFailures }: Parses
  ) {
    const result = ParseRunResult.make({
      ...(yield* finishedResult(run)),
      outcome: "failed",
      monthsParsed,
      parseFailures,
      error: yield* runError(error),
    })
    yield* writeRunRow(source, result)
    return result
  })

  const lastRuns = lastRunsRead(source)

  return {
    // The cells of the kind's parse coverage, for the admin page, which lays
    // them out (parse-coverage.ts): the months' newest versions, and its last
    // finished run, of either trigger, whose parse failures mark months
    // failed. A run in progress is passed over for the one before it.
    parseCoverageCells: mapRead(
      bothReads(kind.newestVersions, lastRecordedRead(source)),
      Effect.fnUntraced(function* ([newestVersions, lastRecorded]) {
        return yield* parseCoverageCells(
          kind.months,
          yield* withOthers(newestVersions, kind.months.others),
          lastRecorded
        )
      })
    ),
    // How many stocks the kind's parsed holdings of `date` hold, for a cell
    // of the coverage an admin opens.
    stocksParsed: (date: string) => stocksParsed(kind.months.tables, date),
    // The run its Workflow runs.
    run: Effect.fn(kind.runName)(function* (
      steps: WorkflowSteps<ArchiveBucket | ArchiveDb | HoldingsDb | R>,
      run: ParseRun
    ): Effect.fn.Return<ParseRunResult, StepFailed> {
      const parses = yield* failingRun(
        steps,
        parseMonths(steps, kind.months, run),
        (message) =>
          recordFailure(run, message, { monthsParsed: 0, parseFailures: [] })
      )
      const derived = kind.derived
      const deriveFailures =
        derived === undefined
          ? []
          : yield* failingRun(steps, deriveDates(steps, derived), (message) =>
              recordFailure(run, message, parses)
            )
      return yield* steps.do(
        "summary",
        summary(run, {
          monthsParsed: parses.monthsParsed,
          parseFailures: [...parses.parseFailures, ...deriveFailures],
        })
      )
    }),
    // The last run and the last finished one, for the admin page.
    lastRuns: {
      ...lastRuns,
      read: (rows: ReadonlyArray<Rows>) => onOwnWorkflow(lastRuns.read(rows)),
    },
    // The runs started in the 30 days to `now`, newest first.
    recent: (now: DateTime.Utc) => {
      const recent = recentRunsRead(source, now)
      return {
        ...recent,
        read: (rows: ReadonlyArray<Rows>) => onOwnWorkflow(recent.read(rows)),
      }
    },
    // The run with `id`, for the day log to open: undefined without one.
    byId: (id: RunId) => {
      const one = runRead(source, id)
      return {
        ...one,
        read: (rows: ReadonlyArray<Rows>) => onOwnWorkflow(one.read(rows)),
      }
    },
    start: (id: RunId, trigger: ParseTrigger) =>
      onOwnWorkflow(startRunOf(source, id, trigger)),
    // What each cron firing runs: one run a day, named after its scheduled
    // date (UTC), unless a run is still in progress.
    scheduled: (scheduledTime: number) =>
      onOwnWorkflow(scheduledRun(source, scheduledTime)),
  }
}

export type ParseRuns<Self, R = never> = ReturnType<typeof parseRunsOf<Self, R>>
