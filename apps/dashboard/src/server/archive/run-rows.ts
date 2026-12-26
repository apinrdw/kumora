// The run rows in ArchiveDb (archive-migrations/0002_runs.sql): one row per
// run of either archive, with the whole run record as JSON beside the
// columns its reads filter and sort on. The statements here read one kind's
// rows, so an admin page can put several in one ArchiveDb batch
// (`readPage`, page-read.ts). Its statements and a row's values are plain
// functions, not Effects, as reportIndexOf (report-index.ts) is: a page part
// holds its statements as data, built at module load, and they only build
// that data, doing no work and never failing.
import { Effect, Option, Schema } from "effect"

import type { Statement } from "../d1.ts"
import { ArchiveDb } from "./archive-db.ts"
import type { RunArchive, RunBase, RunKind, RunOutcome } from "./run.ts"

// The archive and run kind whose rows a statement reads.
export interface ArchiveRunKind {
  readonly archive: RunArchive
  readonly runKind: RunKind
}

// The kind's rows, with kindParams as ?1 and ?2. A later `?` takes the
// next number, ?3 on.
export const OF_KIND = "archive = ?1 AND run_kind = ?2"

export const kindParams = (kind: ArchiveRunKind) =>
  [kind.archive, kind.runKind] as const

// The run the kind's last start claimed: no row before any run.
export const lastRunStatement = (kind: ArchiveRunKind): Statement => ({
  sql: `SELECT record FROM run WHERE ${OF_KIND} AND latest = 1`,
  params: kindParams(kind),
})

// The kind's runs before the last, should the last's record say running: the
// newest, and the newest whose record says it finished, one row when they are
// one run. Only a run that died unrecorded before the last says running, so
// at most one row holds more than a run's start. With no last run, every run
// counts as before it.
// Decision: ArchiveDb is the source of truth for runs
// (apps/dashboard/docs/adr/0128-archivedb-is-the-source-of-truth-for-runs.md)
export const runsBeforeStatement = (kind: ArchiveRunKind): Statement => ({
  sql:
    `SELECT record FROM run WHERE ${OF_KIND} AND id IN (` +
    ["", "AND outcome <> 'running' "]
      .map(
        (finished) =>
          `(SELECT id FROM run WHERE ${OF_KIND} AND latest IS NULL ${finished}` +
          "ORDER BY started_at DESC, id DESC LIMIT 1)"
      )
      .join(", ") +
    `) AND NOT EXISTS (SELECT 1 FROM run WHERE ${OF_KIND} AND latest = 1 ` +
    "AND outcome <> 'running') ORDER BY started_at DESC, id DESC",
  params: kindParams(kind),
})

// A page of the kind's runs whose records say they finished, newest first.
export const finishedRunsStatement = (
  kind: ArchiveRunKind,
  page: { readonly offset: number; readonly limit: number }
): Statement => ({
  sql:
    `SELECT record FROM run WHERE ${OF_KIND} AND outcome <> 'running' ` +
    "ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?",
  params: [...kindParams(kind), page.limit, page.offset],
})

// The runs started at `sinceMs` or later, and before `beforeMs` when given,
// newest first, each record cut to its `fields` in ArchiveDb, a field in
// `counts` to the length of the list of the record it names: 30 days of
// hourly runs of the largest record would hold 720 MiB, past a Worker's 128.
// `->` keeps each field's JSON type, where json_extract would turn true into
// 1 and an object into text. A field the record lacks, where `->` gives SQL
// NULL rather than JSON null, is removed again, so its decoding default
// applies; `$.""` is a key no record holds, the no-op path of the rest.
// Decision: ArchiveDb is the source of truth for runs
// (apps/dashboard/docs/adr/0128-archivedb-is-the-source-of-truth-for-runs.md)
//
// Decision: a change to a run's result keeps old records decoding
// (apps/dashboard/docs/adr/0052-old-run-records-still-decode.md)
export const recentRunsStatement = (
  kind: ArchiveRunKind,
  fields: ReadonlyArray<string>,
  counts: Readonly<Record<string, string>>,
  sinceMs: number,
  beforeMs?: number
): Statement => ({
  sql:
    `SELECT json_remove(json_object(${fields
      .map((field) => {
        const list = counts[field]
        return list === undefined
          ? `'${field}', record -> '$.${field}'`
          : `'${field}', json_array_length(record, '$.${list}')`
      })
      .join(", ")})${fields
      .filter((field) => counts[field] === undefined)
      .map(
        (field) =>
          `, CASE WHEN record -> '$.${field}' IS NULL THEN '$.${field}' ELSE '$.""' END`
      )
      .join("")}) AS record FROM run WHERE ${OF_KIND} ` +
    `AND started_at >= ? ${beforeMs === undefined ? "" : "AND started_at < ? "}` +
    "ORDER BY started_at DESC, id DESC",
  params: [
    ...kindParams(kind),
    sinceMs,
    ...(beforeMs === undefined ? [] : [beforeMs]),
  ],
})

const DONE = [
  "complete",
  "partial",
] as const satisfies ReadonlyArray<RunOutcome>

// The rows of the runs that isDone takes, to AND with others.
export const IS_DONE = `outcome IN (${DONE.map((done) => `'${done}'`).join(", ")})`

// Whether a run ended complete or partial. A source whose lastDoneStatement is
// read has it as each trigger's reader past retention (run.ts).
export const isDone = ({ outcome }: Pick<RunBase, "outcome">) =>
  DONE.some((done) => done === outcome)

// When the newest of the kind's runs to end complete or partial started, epoch
// ms, however old: no row before any. Runs are never deleted.
export const lastDoneStatement = (kind: ArchiveRunKind): Statement => ({
  sql:
    `SELECT started_at FROM run WHERE ${OF_KIND} AND ${IS_DONE} ` +
    "ORDER BY started_at DESC LIMIT 1",
  params: kindParams(kind),
})

// A page of `trigger`'s runs, newest first.
export const triggerRunsStatement = <Trigger extends string>(
  kind: ArchiveRunKind & { readonly triggers: ReadonlyArray<Trigger> },
  trigger: NoInfer<Trigger>,
  page: { readonly offset: number; readonly limit: number }
): Statement => ({
  sql:
    `SELECT record FROM run WHERE ${OF_KIND} AND trigger = ? ` +
    "ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?",
  params: [...kindParams(kind), trigger, page.limit, page.offset],
})

// The run with `id`: no row while it has none.
export const runStatement = (kind: ArchiveRunKind, id: string): Statement => ({
  sql: `SELECT record FROM run WHERE ${OF_KIND} AND id = ?`,
  params: [...kindParams(kind), id],
})

// The column values of `record`'s row, in RUN_COLUMNS' order.
export const runRow = (record: RunBase) =>
  [
    record.id,
    record.trigger,
    Date.parse(record.startedAt),
    record.outcome,
    JSON.stringify(record),
  ] as const

export const RUN_COLUMNS = "id, trigger, started_at, outcome, record"

// Writes `record` as its run's row, the claim it holds kept. Only a start
// inserts a run's row; this rewrites it as the run goes on.
// Decision: ArchiveDb is the source of truth for runs
// (apps/dashboard/docs/adr/0128-archivedb-is-the-source-of-truth-for-runs.md)
export const writeRunRow = Effect.fnUntraced(function* (
  kind: ArchiveRunKind,
  record: RunBase
) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        `INSERT INTO run (archive, run_kind, ${RUN_COLUMNS}) ` +
        "VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (archive, run_kind, id) DO UPDATE SET " +
        "trigger = excluded.trigger, started_at = excluded.started_at, " +
        "outcome = excluded.outcome, record = excluded.record",
      params: [...kindParams(kind), ...runRow(record)],
    },
  ])
})

const recordOf = (row: Record<string, unknown>) => row["record"]

// Each row's record, decoded with today's `schema`. A record that no longer
// decodes is passed over.
export const decodeRuns = <A>(
  schema: Schema.Codec<A, unknown>,
  rows: ReadonlyArray<Record<string, unknown>>
) =>
  Effect.sync(() => {
    const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema))
    return rows.flatMap((row) => Option.toArray(decode(recordOf(row))))
  })

// The one row's record, decoded with today's `schema`: undefined with no
// row.
export const decodeRun = <A>(
  schema: Schema.Codec<A, unknown>,
  rows: ReadonlyArray<Record<string, unknown>>
) =>
  rows[0] === undefined
    ? Effect.succeed(undefined)
    : Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
        recordOf(rows[0])
      )
