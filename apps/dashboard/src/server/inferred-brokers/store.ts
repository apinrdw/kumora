// The inferred brokers in HoldingsDb (holdings-migrations/
// 0025_inferred_broker.sql and 0026_inferred_broker_earlier_day.sql): which
// filed days wait to be matched, and what a match found with the trades
// behind it.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import type { BrokerMatch, FiledSide } from "@/domain/inferred-broker"

import {
  decodeRows,
  jsonChunker,
  type SqlValue,
  type Statement,
} from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { INFERRED_BROKER_VERSION } from "./version.ts"

// A filed day built in the broker totals, and when, with the day tried where
// no broker fits it: two trading days earlier, null when IDX's baked schedule
// doesn't reach it, and when that one was built, null when it isn't.
const FiledDay = Schema.Struct({
  day: WibDate,
  builtAt: Schema.String,
  earlierDay: Schema.NullOr(WibDate),
  earlierBuiltAt: Schema.NullOr(Schema.String),
})
export type FiledDay = typeof FiledDay.Type

// One holder's buys, or its sells, of one day in an ownership change.
export interface FiledUnit extends FiledSide {
  readonly disclosure: string
  readonly holderNumber: number
  readonly code: StockCode
  // The read of the change it is from.
  readonly parsedAt: string
}

// The buys and sells filed on the days of ?1, `FiledDay`s as arrays, whose
// match is missing or of another read of the change, another build of the day
// or another version of the rule, ?2. One that no broker fits on the filed day
// is due again too once the earlier day is another, or another build of it,
// its first included.
const DUE = `
  FROM (
    SELECT value->>0 AS day, value->>1 AS built_at,
      value->>2 AS earlier_day, value->>3 AS earlier_built_at
    FROM json_each(?1)
  ) b
  CROSS JOIN ownership_change_transaction t ON t.date = b.day
  JOIN ownership_change c ON c.disclosure_key = t.disclosure_key
  LEFT JOIN inferred_broker_match m ON m.disclosure_key = t.disclosure_key
    AND m.holder_number = t.holder_number AND m.kind = t.kind
    AND m.day = t.date
  WHERE t.kind IN ('buy', 'sell') AND c.stock_code IS NOT NULL
    AND (
      m.disclosure_key IS NULL OR m.parsed_at <> c.parsed_at
      OR m.built_at <> b.built_at OR m.rule_version <> ?2
      OR (
        (m.outcome = 'none' OR m.matched_day <> m.day)
        AND (
          m.earlier_day IS NOT b.earlier_day
          OR m.earlier_built_at IS NOT b.earlier_built_at
        )
      )
    )`

const dueParams = (days: ReadonlyArray<FiledDay>) =>
  Effect.succeed([
    JSON.stringify(
      days.map(({ day, builtAt, earlierDay, earlierBuiltAt }) => [
        day,
        builtAt,
        earlierDay,
        earlierBuiltAt,
      ])
    ),
    INFERRED_BROKER_VERSION,
  ])

// The newest `limit` of `days` with an ownership change to match.
export const dueDays = Effect.fnUntraced(function* (
  days: ReadonlyArray<FiledDay>,
  limit: number
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT DISTINCT b.day, b.built_at AS builtAt, " +
        "b.earlier_day AS earlierDay, b.earlier_built_at AS earlierBuiltAt " +
        `${DUE} ` +
        "ORDER BY b.day DESC LIMIT ?3",
      params: [...(yield* dueParams(days)), limit],
    },
  ])
  return yield* decodeRows(FiledDay)(rows)
})

const DueRow = Schema.Struct({
  disclosure: Schema.String,
  holderNumber: Schema.Number,
  side: Schema.Literals(["buy", "sell"]),
  code: StockCode,
  parsedAt: Schema.String,
  shares: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
})

// The transactions of a day read at once: more than one ownership change has,
// whose three files at most hold 360,000 characters (attachment-text.ts).
const TRANSACTIONS_READ = 20_000

// What is filed on `filed` and waits to be matched, a stock's together. With
// more than TRANSACTIONS_READ, the first sides that fit whole: the day stays
// due, so the next run reads on from there.
export const dueUnits = Effect.fnUntraced(function* (filed: FiledDay) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql:
        "SELECT t.disclosure_key AS disclosure, " +
        "t.holder_number AS holderNumber, t.kind AS side, " +
        "c.stock_code AS code, c.parsed_at AS parsedAt, t.shares, t.price " +
        `${DUE} ORDER BY c.stock_code, t.disclosure_key, t.holder_number, ` +
        `t.kind, t.number LIMIT ${TRANSACTIONS_READ + 1}`,
      params: yield* dueParams([filed]),
    },
  ])
  const units = new Map<
    string,
    FiledUnit & { transactions: Array<FiledSide["transactions"][number]> }
  >()
  for (const { shares, price, ...unit } of yield* decodeRows(DueRow)(rows)) {
    const key = `${unit.disclosure} ${unit.holderNumber} ${unit.side}`
    const held = units.get(key)
    if (held !== undefined) held.transactions.push({ shares, price })
    else units.set(key, { ...unit, transactions: [{ shares, price }] })
  }
  const read = [...units.values()]
  // The last one's further transactions, if any, weren't read.
  return rows.length > TRANSACTIONS_READ ? read.slice(0, -1) : read
})

const DayCounts = Schema.Struct({
  // The stocks filed on it that have an answer.
  stocks: Schema.Number,
  // By a broker of the day, and of the one two trading days earlier.
  named: Schema.Number,
  namedEarlier: Schema.Number,
  several: Schema.Number,
  none: Schema.Number,
})

// How many holders' sides of `day` have each answer, of those matched against
// its build at `builtAt`, whichever run or attempt stored them.
export const dayCounts = Effect.fnUntraced(function* (
  day: WibDate,
  builtAt: string
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT count(DISTINCT c.stock_code) AS stocks,
        count(*) FILTER (WHERE m.matched_day = m.day) AS named,
        count(*) FILTER (WHERE m.matched_day <> m.day) AS namedEarlier,
        count(*) FILTER (WHERE m.outcome = 'several') AS several,
        count(*) FILTER (WHERE m.outcome = 'none') AS none
        FROM (
          SELECT DISTINCT disclosure_key, holder_number, kind, date
          FROM ownership_change_transaction WHERE date = ?
        ) t
        CROSS JOIN ownership_change c ON c.disclosure_key = t.disclosure_key
        CROSS JOIN inferred_broker_match m ON m.disclosure_key = t.disclosure_key
          AND m.holder_number = t.holder_number AND m.kind = t.kind
          AND m.day = t.date
        WHERE m.parsed_at = c.parsed_at AND m.built_at = ?
          AND m.rule_version = ?`,
      params: [day, builtAt, INFERRED_BROKER_VERSION],
    },
  ])
  const [counts] = yield* decodeRows(DayCounts)(rows)
  return counts
})

// The statements one D1 batch carries, as a broker totals build's.
const STATEMENTS_PER_BATCH = 10

const MATCH_COLUMNS =
  "disclosure_key, holder_number, kind, outcome, broker, fit, broker_lots, " +
  "parsed_at"
const TRADE_COLUMNS =
  "disclosure_key, holder_number, kind, number, time, price, lots"

const valuesOf = (columns: string) =>
  Effect.succeed(
    columns
      .split(", ")
      .map((_, index) => `value->>${index}`)
      .join(", ")
  )

// The rows gathered before they are written: a few matches of the most trades,
// under 2 MiB of text.
const ROWS_HELD = 10_000

// Gathers a day's matches as JSON text, their trades too, and writes them
// each ROWS_HELD rows, the rest at `store`: a day's matches have no bound but
// its holders. They are matched against `day` as built at `builtAt`, or, given
// `earlier`, against that day and its build once no broker fit `day`.
//
// Each unit's old match goes first and its new one last, so a write that
// stops halfway leaves it unmatched, for a retry or the next run.
//
// A match's trades past its listed ones are one row: the last one's number, so
// the highest number is how many it had, their lots, and a price of 0, as they
// can differ in it.
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
//
// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
export const matchesOf = Effect.fnUntraced(function* (
  day: WibDate,
  builtAt: string,
  earlier?: Pick<FiledDay, "earlierDay" | "earlierBuiltAt">
) {
  let matches = yield* jsonChunker()
  let trades = yield* jsonChunker()
  let rows = 0
  const store = Effect.gen(function* () {
    if (rows === 0) return
    const units = yield* matches.chunks
    const each = (
      chunks: ReadonlyArray<string>,
      sql: string,
      extra: ReadonlyArray<SqlValue>
    ) => chunks.map((chunk): Statement => ({ sql, params: [...extra, chunk] }))
    const statements = [
      ...["inferred_broker_match", "inferred_broker_trade"].flatMap((table) =>
        each(
          units,
          `DELETE FROM ${table} WHERE (disclosure_key, holder_number, kind, ` +
            "day) IN (SELECT value->>0, value->>1, value->>2, ? " +
            "FROM json_each(?))",
          [day]
        )
      ),
      ...each(
        yield* trades.chunks,
        `INSERT INTO inferred_broker_trade (day, ${TRADE_COLUMNS}) ` +
          `SELECT ?, ${yield* valuesOf(TRADE_COLUMNS)} FROM json_each(?)`,
        [day]
      ),
      ...each(
        units,
        "INSERT INTO inferred_broker_match (day, built_at, rule_version, " +
          `earlier_day, earlier_built_at, ${MATCH_COLUMNS}, matched_day) ` +
          `SELECT ?1, ?2, ?3, ?4, ?5, ${yield* valuesOf(MATCH_COLUMNS)}, ` +
          "CASE value->>3 WHEN 'named' THEN coalesce(?4, ?1) END " +
          "FROM json_each(?6)",
        [
          day,
          builtAt,
          INFERRED_BROKER_VERSION,
          earlier?.earlierDay ?? null,
          earlier?.earlierBuiltAt ?? null,
        ]
      ),
    ]
    const db = yield* HoldingsDb
    for (let at = 0; at < statements.length; at += STATEMENTS_PER_BATCH)
      yield* db.batch(statements.slice(at, at + STATEMENTS_PER_BATCH))
    matches = yield* jsonChunker()
    trades = yield* jsonChunker()
    rows = 0
  })
  const add = Effect.fnUntraced(function* (
    unit: FiledUnit,
    match: BrokerMatch
  ) {
    const key = [unit.disclosure, unit.holderNumber, unit.side]
    yield* matches.add([
      ...key,
      match.outcome,
      ...(match.outcome === "named"
        ? [match.broker, match.fit, match.lots]
        : [null, null, null]),
      unit.parsedAt,
    ])
    rows++
    if (match.outcome === "named") {
      const { listed, count, restLots } = match.trades
      for (const [index, { time, price, lots }] of listed.entries())
        yield* trades.add([...key, index + 1, time ?? null, price, lots])
      if (count > listed.length)
        yield* trades.add([...key, count, null, 0, restLots])
      rows += listed.length + 1
    }
    if (rows >= ROWS_HELD) yield* store
  })
  return { add, store }
})
