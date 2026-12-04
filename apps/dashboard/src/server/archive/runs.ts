// An archive's run store and starting its runs: one ArchiveDb row per run
// (run-rows.ts), the one-run-at-a-time start from its cron or an admin page,
// and the last run the page shows. Spec apinrdw/kumora#303, "Starting a
// run", and #659. Each archive passes its ArchiveSource (run.ts) and
// provides its own ArchiveBucket, for the cutover import (run-import.ts), and
// its own ArchiveWorkflow. Its page parts (`lastRunRead`, `runRead`,
// `lastRunsRead`, `lastRecordedRead`, `latestRunWhereRead`) and their
// statements are plain functions, not Effects, as reportIndexOf
// (report-index.ts) is: each archive builds them once at module load, and
// they only return a part (page-read.ts), whose `read` is the Effect.
import { DateTime, Effect, Schema } from "effect"

import type { Statement } from "../d1.ts"
import type { ArchiveDbError } from "./archive-db.ts"
import { ArchiveDb } from "./archive-db.ts"
import type { ArchiveBucket, BucketError } from "./bucket.ts"
import { RETENTION } from "./retention.ts"
import {
  type ArchiveSource,
  type RunBase,
  RunId,
  type RunSummaryBase,
} from "./run.ts"
import type { Rows } from "./page-read.ts"
import { importedKind, importOnce } from "./run-import.ts"
import {
  type ArchiveRunKind,
  decodeRun,
  decodeRuns,
  kindParams,
  lastRunStatement,
  finishedRunsStatement,
  OF_KIND,
  RUN_COLUMNS,
  runRow,
  runsBeforeStatement,
  runStatement,
  triggerRunsStatement,
  writeRunRow,
} from "./run-rows.ts"
import { isInProgress, type RunView, viewRun } from "./run-view.ts"
import {
  ArchiveWorkflow,
  DuplicateRunId,
  type WorkflowError,
} from "./workflow.ts"

// The run the kind's last start claimed is still in progress.
class RunInProgress extends Schema.TaggedError<RunInProgress>()(
  "RunInProgress",
  { id: RunId }
) {}

// The run the kind's last start claimed, judged against its instance's
// status whatever its record says, as a start must: a run's summary step
// rewrites its record before its instance has ended. Undefined before any
// run.
const judgeLatest = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>,
  rows: Rows
) =>
  Effect.gen(function* () {
    const result = yield* decodeRun(source.result, rows)
    if (result === undefined) return undefined
    const instance = yield* (yield* ArchiveWorkflow).status(result.id)
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    return { result, inProgress: yield* isInProgress(result, instance, now) }
  })

// `result` as an admin page shows it, judged against its Workflow instance's
// status, which only a record that still says running needs.
export const judged = <RunRecord extends RunBase>(result: RunRecord) =>
  Effect.gen(function* () {
    const instance =
      result.outcome === "running"
        ? yield* (yield* ArchiveWorkflow).status(result.id)
        : undefined
    return yield* viewRun(
      result,
      instance,
      DateTime.toEpochMillis(yield* DateTime.now)
    )
  })

// The one run `statement` selects, judged as the admin page shows it:
// undefined without one.
const viewedRunRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>,
  statement: Statement
) => ({
  kinds: [importedKind(source)],
  statements: [statement],
  read: ([rows = []]: ReadonlyArray<Rows>) =>
    Effect.gen(function* () {
      const result = yield* decodeRun(source.result, rows)
      return result === undefined ? undefined : yield* judged(result)
    }),
})

// The last run, for the admin page: undefined before any run.
export const lastRunRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>
) => viewedRunRead(source, lastRunStatement(source))

// The run with `id`, for a day log to open: undefined when the kind has none.
export const runRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>,
  id: RunId
) => viewedRunRead(source, runStatement(source, id))

// The last run and the last finished one, each undefined when there is none:
// the same run unless the last is in progress. A run that ended without its
// summary finished as failed, though its record says running.
export interface LastRuns<RunRecord extends RunBase> {
  readonly last: RunView<RunRecord> | undefined
  readonly lastFinished: RunView<RunRecord> | undefined
}

export const lastRunsRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>
) => {
  const lastRun = lastRunRead(source)
  return {
    kinds: lastRun.kinds,
    statements: [...lastRun.statements, runsBeforeStatement(source)],
    read: ([latest = [], before = []]: ReadonlyArray<Rows>) =>
      Effect.gen(function* () {
        const last = yield* lastRun.read([latest])
        const finished = (view: RunView<RunRecord>) =>
          view.result.outcome !== "running"
        const lastFinished =
          last !== undefined && finished(last)
            ? last
            : (yield* Effect.forEach(
                yield* decodeRuns(source.result, before),
                judged
              )).find(finished)
        return { last, lastFinished } satisfies LastRuns<RunRecord>
      }),
  }
}

// Rows read at a time while looking for the newest run a reader takes: the
// newest, and the one before should the newest be passed over. Each row
// holds a whole record, and a page rides in the admin page's batch with
// every other kind's. lastKseiDeepBackfills (../ksei/runs.ts) needs at least
// two.
// Decision: ArchiveDb is the source of truth for runs
// (apps/dashboard/docs/adr/0128-archivedb-is-the-source-of-truth-for-runs.md)
const PAGE_ROWS = 2

const triggerPage = <Trigger extends string>(
  source: ArchiveRunKind & { readonly triggers: ReadonlyArray<Trigger> },
  trigger: NoInfer<Trigger>,
  offset: number
) => triggerRunsStatement(source, trigger, { offset, limit: PAGE_ROWS })

// The newest run of `trigger` that its reader past retention takes, however
// old: undefined when it takes none. It reads the trigger's rows newest
// first, a page at a time, and stops at the first taken: the first page
// rides in the page's batch, and a later one, which only a trigger whose
// newest PAGE_ROWS runs are all passed over needs, has a batch of its own. A
// record that no longer decodes is passed over. Only a trigger with a reader
// past retention has one: the cutover import brought its run along.
export const latestRunWhereRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
  Kept extends Trigger,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord> & {
    readonly readersPastRetention: Readonly<
      Record<Kept, (run: RunRecord) => boolean>
    >
  },
  trigger: Kept
) => ({
  kinds: [importedKind(source)],
  statements: [triggerPage(source, trigger, 0)],
  read: ([first = []]: ReadonlyArray<Rows>) =>
    Effect.gen(function* () {
      let rows = first
      for (let offset = 0; ; offset += PAGE_ROWS) {
        const taken = (yield* decodeRuns(source.result, rows)).find(
          source.readersPastRetention[trigger]
        )
        if (taken !== undefined) return taken
        if (rows.length < PAGE_ROWS) return undefined
        // The first page's batch imported the kind.
        ;[rows = []] = yield* (yield* ArchiveDb).batch([
          triggerPage(source, trigger, offset + PAGE_ROWS),
        ])
      }
    }),
})

// The newest run whose record says it finished, undefined when none does: a
// run that is in progress, or died unrecorded, is passed over for the one
// before it, and so is a record that no longer decodes. It reads the rows
// lastRunsRead does. A batch of its own follows only when no run before the
// last decodes.
export const lastRecordedRead = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>
) => ({
  kinds: [importedKind(source)],
  statements: [lastRunStatement(source), runsBeforeStatement(source)],
  read: ([latest = [], before = []]: ReadonlyArray<Rows>) =>
    Effect.gen(function* () {
      const finishedOf = (rows: Rows) =>
        Effect.map(decodeRuns(source.result, rows), (runs) =>
          runs.find(({ outcome }) => outcome !== "running")
        )
      const newest = yield* finishedOf([...latest, ...before])
      if (newest !== undefined || before.length === 0) return newest
      for (let offset = 0; ; offset += PAGE_ROWS) {
        const [rows = []] = yield* (yield* ArchiveDb).batch([
          finishedRunsStatement(source, { offset, limit: PAGE_ROWS }),
        ])
        const older = yield* finishedOf(rows)
        if (older !== undefined || rows.length < PAGE_ROWS) return older
      }
    }),
})

// Claims lost to other starts before a start gives up. Each loss is to a
// start that claimed after this one judged the holder, so losing again
// means that start's run ended before this one judged it in turn.
const CLAIM_ATTEMPTS = 3

// Claims the start of `running`'s run by inserting its row as the one the
// kind's last start claimed, unless the run that holds the claim is in
// progress or `running`'s id ran before. Of two starts that judged the same
// holder, the unique index lets one insert; the other judges again against
// the winner, up to CLAIM_ATTEMPTS times. Only a uniqueness conflict counts
// as a lost claim: any other refusal of the row fails the start.
// Decision: the latest run row is the one claim on a run
// (apps/dashboard/docs/adr/0127-the-latest-run-row-is-the-one-claim-on-a-run.md)
const claim = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>,
  running: RunRecord,
  attempt = 1
): Effect.Effect<
  void,
  | RunInProgress
  | DuplicateRunId
  | ArchiveDbError
  | BucketError
  | WorkflowError
  | Schema.SchemaError,
  ArchiveDb | ArchiveBucket | ArchiveWorkflow
> =>
  Effect.gen(function* () {
    const db = yield* ArchiveDb
    const [taken = [], holder = []] = yield* db.batch([
      runStatement(source, running.id),
      lastRunStatement(source),
    ])
    if (taken.length > 0) return yield* new DuplicateRunId({ id: running.id })
    const latest = yield* judgeLatest(source, holder)
    if (latest?.inProgress)
      return yield* new RunInProgress({ id: latest.result.id })
    const [inserted = [], winner = []] = yield* db
      .batch([
        ...handOn(source, latest?.result.id, running.id),
        {
          sql:
            `INSERT INTO run (archive, run_kind, ${RUN_COLUMNS}, latest) ` +
            "VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT DO NOTHING RETURNING id",
          params: [...kindParams(source), ...runRow(running)],
        },
        lastRunStatement(source),
      ])
      .pipe(Effect.map((results) => results.slice(-2)))
    if (inserted.length > 0) return
    if (attempt < CLAIM_ATTEMPTS)
      return yield* claim(source, running, attempt + 1)
    return yield* lostClaim(source, running.id, winner)
  })

// Hands the claim on from `held`, the holder a start judged ended, to the
// run `running` inserts, in the same transaction as the insert, and only
// while the id is free, so a refused insert never leaves the kind without a
// claim. None before any run.
const handOn = (
  kind: ArchiveRunKind,
  held: RunId | undefined,
  running: RunId
): ReadonlyArray<Statement> =>
  held === undefined
    ? []
    : [
        {
          sql:
            `UPDATE run SET latest = NULL WHERE ${OF_KIND} AND id = ?3 ` +
            `AND latest = 1 AND NOT EXISTS (SELECT 1 FROM run WHERE ` +
            `${OF_KIND} AND id = ?4)`,
          params: [...kindParams(kind), held, running],
        },
      ]

// Why a start lost its last claim: to the run whose row holds it in
// `holder`, or, with none, to `id` having run first.
const lostClaim = <RunRecord extends RunBase>(
  source: { readonly result: Schema.Codec<RunRecord, unknown> },
  id: RunId,
  holder: Rows
) =>
  Effect.gen(function* () {
    const winner = yield* decodeRun(source.result, holder)
    return yield* winner === undefined
      ? new DuplicateRunId({ id })
      : new RunInProgress({ id: winner.id })
  })

// Claims the start, with the run's `running` record, then creates the run's
// Workflow instance, kept for RETENTION. The record is in place before
// `create`: after `create`, the run's own steps may already have ended it,
// and writing `running` then would never be undone (apinrdw/kumora#309).
export const startRunOf = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger, Summary, RunRecord>,
  id: RunId,
  trigger: Trigger
) =>
  Effect.gen(function* () {
    yield* importOnce(source)
    const record = yield* source.running({
      id,
      trigger,
      startedAt: DateTime.toDateUtc(yield* DateTime.now),
    })
    yield* claim(source, record)
    yield* (yield* ArchiveWorkflow)
      .create({ id, params: { trigger }, retention: RETENTION })
      .pipe(
        // No instance will ever rewrite this record: end it here, so it
        // doesn't hold off runs as in progress.
        Effect.tapError((error) =>
          error._tag === "WorkflowError"
            ? Effect.gen(function* () {
                yield* Effect.logError(
                  "The archive Workflow refused a run",
                  error
                )
                yield* writeRunRow(source, {
                  ...record,
                  finishedAt: DateTime.formatIso(yield* DateTime.now),
                  outcome: "failed",
                  error: "The Workflow refused to start the run.",
                })
              })
            : Effect.void
        )
      )
  })

// What each cron firing runs: one run per firing, named after its scheduled
// time, unless a run is still in progress.
export const scheduledRun = <
  Trigger extends string,
  Summary extends RunSummaryBase,
  RunRecord extends RunBase,
>(
  source: ArchiveSource<Trigger | "cron", Summary, RunRecord>,
  scheduledTime: number
) =>
  Effect.gen(function* () {
    const id = yield* source.runIdAt("cron", scheduledTime)
    yield* startRunOf(source, id, "cron").pipe(
      Effect.catchTags({
        RunInProgress: ({ id: running }) =>
          Effect.logInfo(
            `${source.runName} ${id} skipped: ${running} is in progress`
          ),
        // A second firing for the same scheduled time (a retried invocation).
        DuplicateRunId: () =>
          Effect.logInfo(`${source.runName} ${id} already started`),
        // This firing imported what one invocation can; the next load or
        // start imports more.
        RunsImporting: () =>
          Effect.logWarning(
            `${source.runName} ${id} skipped: its runs are still importing from R2`
          ),
      })
    )
  })
