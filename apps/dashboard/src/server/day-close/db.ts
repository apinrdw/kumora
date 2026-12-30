// DayCloseDb, the Day close D1 (DAY_CLOSE_DB in alchemy.run.ts; schema in
// day-close-migrations/): each sealed trading day's Day close, which its
// trading-day object writes at the seal and Market Summary reads (spec
// apinrdw/kumora#1045). Code reaches it only through `batch`, which runs its
// statements in order as one transaction, as D1's `batch` does. Tests
// provide an in-memory SQLite one.
import { StockCode, WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Context, Effect, Layer, Schema } from "effect"

import type { DayClose, KeptIhsgClose } from "@/lib/market-summary"

import {
  d1Batch,
  decodeRows,
  jsonChunks,
  type D1Batch,
  type Statement,
} from "../d1.ts"
import { storeFailure } from "../store-failure.ts"

export class DayCloseDbError extends Schema.TaggedError<DayCloseDbError>()(
  "DayCloseDbError",
  { cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(storeFailure("DayCloseDb", this.cause))
  }
}

export class DayCloseDb extends Context.Service<
  DayCloseDb,
  {
    // Each statement's rows, in order, and the rows the batch wrote. A
    // failing statement rolls back the whole batch.
    readonly batch: (
      statements: ReadonlyArray<Statement>
    ) => Effect.Effect<D1Batch, DayCloseDbError>
  }
>()("dashboard/day-close/DayCloseDb") {}

export const dayCloseDbD1 = Layer.effect(
  DayCloseDb,
  Effect.gen(function* () {
    const db = (yield* WorkerEnv).DAY_CLOSE_DB
    return DayCloseDb.of({
      batch: (statements) =>
        d1Batch(db, statements, (cause) => new DayCloseDbError({ cause })),
    })
  })
)

// One sealed day's Day close: every traded code's row, and IHSG's close
// that day when the day had an IHSG frame.
export interface SealedDay {
  readonly day: WibDate
  readonly closes: ReadonlyArray<DayClose>
  readonly ihsgClose: number | undefined
}

const COLUMNS = [
  "code",
  "last",
  "previous_close",
  "open",
  "high",
  "low",
  "value",
  "volume",
  "frequency",
  "regular_value",
] as const

// Decision: a Day close is kept at the seal, in a D1 of its own
// (apps/dashboard/docs/adr/0184-a-day-close-is-kept-at-the-seal-in-a-d1-of-its-own.md)
//
// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
//
// The day's rows replace any a seal before wrote, in one batch, its
// sealed-days row with them, so a seal run again leaves one row a code.
export const writeDayClose = Effect.fnUntraced(function* (sealed: SealedDay) {
  const chunks = yield* jsonChunks(
    sealed.closes.map((row) => [
      row.code,
      row.last,
      row.previousClose ?? null,
      row.open,
      row.high,
      row.low,
      row.value,
      row.volume,
      row.frequency,
      row.regularValue,
    ])
  )
  const insert =
    `INSERT INTO day_close (day, ${COLUMNS.join(", ")}) ` +
    `SELECT ?, ${COLUMNS.map((_, index) => `value->>${index}`).join(", ")} ` +
    "FROM json_each(?)"
  yield* (yield* DayCloseDb).batch([
    { sql: "DELETE FROM day_close WHERE day = ?", params: [sealed.day] },
    ...chunks.map((chunk) => ({ sql: insert, params: [sealed.day, chunk] })),
    {
      sql: "INSERT OR REPLACE INTO sealed_days (day, ihsg_close) VALUES (?, ?)",
      params: [sealed.day, sealed.ihsgClose ?? null],
    },
  ])
})

const SealedDayRow = Schema.Struct({
  day: WibDate,
  ihsgClose: Schema.NullOr(Schema.Number),
})

const DayCloseRow = Schema.Struct({
  code: StockCode,
  last: Schema.Number,
  previousClose: Schema.NullOr(Schema.Number),
  open: Schema.Number,
  high: Schema.Number,
  low: Schema.Number,
  value: Schema.Number,
  volume: Schema.Number,
  frequency: Schema.Number,
  regularValue: Schema.Number,
})

const ROW_COLUMNS =
  "code, last, previous_close AS previousClose, open, high, low, value, " +
  "volume, frequency, regular_value AS regularValue"

// Decision: a Day close is kept at the seal, in a D1 of its own
// (apps/dashboard/docs/adr/0184-a-day-close-is-kept-at-the-seal-in-a-d1-of-its-own.md)
//
// The newest day with a Day close, and the newest one before it with its
// IHSG close, for IHSG's change; none before the first seal that wrote one.
// One batch, so it waits for one trip: the rows' statement finds the newest
// day for itself.
export const readLatestDayClose = Effect.gen(function* () {
  const {
    rows: [days = [], rows = []],
  } = yield* (yield* DayCloseDb).batch([
    {
      sql: "SELECT day, ihsg_close AS ihsgClose FROM sealed_days ORDER BY day DESC LIMIT 2",
      params: [],
    },
    {
      sql: `SELECT ${ROW_COLUMNS} FROM day_close WHERE day = (SELECT MAX(day) FROM sealed_days)`,
      params: [],
    },
  ])
  const [newest, before] = yield* decodeRows(SealedDayRow)(days)
  if (newest === undefined) return undefined
  const closes = yield* decodeRows(DayCloseRow)(rows)
  return {
    day: newest.day,
    ihsgClose: newest.ihsgClose ?? undefined,
    closes: closes.map(({ previousClose, ...row }): DayClose =>
      previousClose === null ? row : { ...row, previousClose }
    ),
    before:
      before === undefined
        ? undefined
        : ({
            day: before.day,
            ihsgClose: before.ihsgClose ?? undefined,
          } satisfies KeptIhsgClose),
  }
})
