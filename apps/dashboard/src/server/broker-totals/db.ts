// BrokerTotalsDb, the broker totals D1 (BROKER_TOTALS_DB in alchemy.run.ts;
// schema in broker-totals-migrations/): each buildable day's per-broker
// totals and daily candles, which its trading-day object writes (spec
// apinrdw/kumora#437, "Dashboard: broker totals DB") and the stock page reads
// by range. Code reaches it only through `batch`, which runs its statements
// in order as one transaction, as D1's `batch` does. Tests provide an
// in-memory SQLite one.
import { BrokerCode, InvestorType, StockCode, WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Context, DateTime, Effect, Layer, Schema } from "effect"

import type { InventoryWindow, RangePreset } from "@/lib/inventory-view"

import { d1Batch, type D1Batch, type Statement } from "../d1.ts"
import { monthRows } from "../holdings/month-replace.ts"
import { storeFailure } from "../store-failure.ts"

export class BrokerTotalsDbError extends Schema.TaggedError<BrokerTotalsDbError>()(
  "BrokerTotalsDbError",
  { cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(storeFailure("BrokerTotalsDb", this.cause))
  }
}

export class BrokerTotalsDb extends Context.Service<
  BrokerTotalsDb,
  {
    // Each statement's rows, in order, and the rows the batch wrote. A
    // failing statement rolls back the whole batch.
    readonly batch: (
      statements: ReadonlyArray<Statement>
    ) => Effect.Effect<D1Batch, BrokerTotalsDbError>
  }
>()("dashboard/broker-totals/BrokerTotalsDb") {}

export const brokerTotalsDbD1 = Layer.effect(
  BrokerTotalsDb,
  Effect.gen(function* () {
    const db = (yield* WorkerEnv).BROKER_TOTALS_DB
    return BrokerTotalsDb.of({
      batch: (statements) =>
        d1Batch(db, statements, (cause) => new BrokerTotalsDbError({ cause })),
    })
  })
)

// One broker's buys and sells of one stock on a day, by investor type.
export interface BrokerTotal {
  readonly code: StockCode
  readonly broker: BrokerCode
  readonly investorType: InvestorType
  readonly buyLots: number
  readonly buyValue: number
  readonly sellLots: number
  readonly sellValue: number
  // The regular-board trades it bought and sold in, walk-filled ones too. A
  // self-cross counts once on each side.
  readonly buyFreq: number
  readonly sellFreq: number
}

// One stock's regular-board day.
export interface DayCandle {
  readonly code: StockCode
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
  readonly value: number
  // The regular-board trades counted, walk-filled ones too.
  readonly trades: number
}

// What a build makes of one day.
export interface DayBuild {
  readonly totals: ReadonlyArray<BrokerTotal>
  readonly candles: ReadonlyArray<DayCandle>
  // The trades of 1..N the day missed.
  readonly missingTrades: number
}

const TOTALS_COLUMNS = [
  "code",
  "broker",
  "investor_type",
  "buy_lots",
  "buy_value",
  "sell_lots",
  "sell_value",
  "buy_freq",
  "sell_freq",
]
const CANDLES_COLUMNS = [
  "code",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "value",
  "trades",
]

// Decision: D1 inserts go in json_each chunks under D1's statement limits
// (apps/dashboard/docs/adr/0018-d1-inserts-go-in-json-each-chunks-under-statement-limits.md)
const STATEMENTS_PER_BATCH = 10

// The day's rows of one table as INSERT statements.
const insertsOf = Effect.fnUntraced(function* <Row>(
  day: WibDate,
  table: string,
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<Row>,
  values: (row: Row) => Statement["params"]
) {
  const chunks = yield* monthRows(table, columns)
  for (const row of rows) yield* chunks.add(values(row))
  const sql =
    `INSERT INTO ${table} (day, ${columns.join(", ")}) ` +
    `SELECT ?, ${columns.map((_, index) => `value->>${index}`).join(", ")} ` +
    "FROM json_each(?)"
  return (yield* chunks.gathered).chunks.map((chunk): Statement => ({
    sql,
    params: [day, chunk],
  }))
})

// The day's rows deleted, its built-days row first, so a day it stops
// halfway reads as a gap.
const deleteDay = Effect.fnUntraced(function* (
  day: WibDate
): Effect.fn.Return<ReadonlyArray<Statement>> {
  return [
    { sql: "DELETE FROM built_days WHERE day = ?", params: [day] },
    { sql: "DELETE FROM totals WHERE day = ?", params: [day] },
    { sql: "DELETE FROM candles WHERE day = ?", params: [day] },
  ]
})

// A built day no longer buildable, made a gap until it builds again.
export const clearBuiltDay = Effect.fnUntraced(function* (day: WibDate) {
  yield* (yield* BrokerTotalsDb).batch(yield* deleteDay(day))
})

// Decision: a day's built-days row is deleted first and inserted last
// (apps/dashboard/docs/adr/0019-a-built-day-s-row-is-deleted-first-and-inserted-last.md)
//
// The statements and rows it wrote, for the build's log line.
export const writeBuiltDay = Effect.fnUntraced(function* (
  day: WibDate,
  build: DayBuild,
  version: number,
  builtAt: DateTime.Utc
) {
  const db = yield* BrokerTotalsDb
  const inserts = [
    ...(yield* insertsOf(day, "totals", TOTALS_COLUMNS, build.totals, (row) => [
      row.code,
      row.broker,
      row.investorType,
      row.buyLots,
      row.buyValue,
      row.sellLots,
      row.sellValue,
      row.buyFreq,
      row.sellFreq,
    ])),
    ...(yield* insertsOf(
      day,
      "candles",
      CANDLES_COLUMNS,
      build.candles,
      (row) => [
        row.code,
        row.open,
        row.high,
        row.low,
        row.close,
        row.volume,
        row.value,
        row.trades,
      ]
    )),
  ]
  const batches: Array<ReadonlyArray<Statement>> = [yield* deleteDay(day)]
  for (let at = 0; at < inserts.length; at += STATEMENTS_PER_BATCH)
    batches.push(inserts.slice(at, at + STATEMENTS_PER_BATCH))
  batches.push([
    {
      sql: "INSERT INTO built_days (day, build_version, built_at, missing_trades) VALUES (?, ?, ?, ?)",
      params: [day, version, DateTime.formatIso(builtAt), build.missingTrades],
    },
  ])
  let rowsWritten = 0
  for (const batch of batches)
    rowsWritten += (yield* db.batch(batch)).rowsWritten
  return {
    statements: batches.reduce((sum, batch) => sum + batch.length, 0),
    rowsWritten,
  }
})

const BuiltDayRow = Schema.Struct({
  day: WibDate,
  buildVersion: Schema.Number,
  builtAt: Schema.String,
  missingTrades: Schema.Number,
})

const CandleRow = Schema.Struct({
  day: WibDate,
  open: Schema.Number,
  high: Schema.Number,
  low: Schema.Number,
  close: Schema.Number,
  volume: Schema.Number,
  value: Schema.Number,
  trades: Schema.Number,
})

const TotalRow = Schema.Struct({
  day: WibDate,
  broker: BrokerCode,
  investorType: InvestorType,
  buyLots: Schema.Number,
  buyValue: Schema.Number,
  sellLots: Schema.Number,
  sellValue: Schema.Number,
  buyFreq: Schema.Number,
  sellFreq: Schema.Number,
})

const SpanRow = Schema.Struct({
  earliest: Schema.NullOr(WibDate),
  newest: Schema.NullOr(WibDate),
})
const decodeSpan = Schema.decodeUnknownEffect(SpanRow)

// The first and the newest built day at or before ?1. Each is a subquery of
// its own, which reads one row: MIN and MAX in one SELECT read every built
// day.
const SPAN_SQL =
  "SELECT (SELECT MIN(day) FROM built_days WHERE day <= ?1) AS earliest, " +
  "(SELECT MAX(day) FROM built_days WHERE day <= ?1) AS newest"

// The first and the newest built day at or before `upTo`; both null before
// any build.
export const readBuiltSpan = Effect.fnUntraced(function* (upTo: WibDate) {
  const {
    rows: [[span]],
  } = yield* (yield* BrokerTotalsDb).batch([{ sql: SPAN_SQL, params: [upTo] }])
  return yield* decodeSpan(span).pipe(Effect.orDie)
})

const decodeBuiltDays = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      day: WibDate,
      buildVersion: Schema.Number,
      builtAt: Schema.String,
    })
  )
)

// Every built day, the build version that built it and when, for the
// reconcile (./reconcile.ts) and the inferred broker run
// (../inferred-brokers/match-run.ts): a row a day.
export const readBuiltDays = Effect.gen(function* () {
  const {
    rows: [days],
  } = yield* (yield* BrokerTotalsDb).batch([
    {
      sql: "SELECT day, build_version AS buildVersion, built_at AS builtAt FROM built_days",
      params: [],
    },
  ])
  return yield* decodeBuiltDays(days).pipe(Effect.orDie)
})

const decodeRange = Schema.decodeUnknownEffect(
  Schema.Struct({
    span: SpanRow,
    builtDays: Schema.Array(BuiltDayRow),
    candles: Schema.Array(CandleRow),
    totals: Schema.Array(TotalRow),
  })
)

// How far back from its last day each preset, and a Custom range at most,
// is read, as SQLite date modifiers.
//
// The spans of months go back 4 days more, and the caller trims them to the
// range `rangeStart` or `customWindow` gives. Where the month moved back to
// is shorter, SQLite rolls the date forward into the next one, by at most 3
// days, and `shiftDay` clamps it to the month's end: 3 months before 31 May
// is 3 March to one and 28 February to the other. Two weeks and the year's
// start move no month, so they are read as they are.
const MOVED_BACK: Record<RangePreset | "custom", string> = {
  "2W": "'-13 days'",
  "1M": "'-1 months', '-4 days'",
  "3M": "'-3 months', '-4 days'",
  "6M": "'-6 months', '-4 days'",
  YTD: "'start of year'",
  "1Y": "'-1 years', '-4 days'",
  custom: "'-2 years', '-4 days'",
}

// The range read is one batch, so it waits for one trip to the database, and
// a day rebuilt meanwhile reads whole or as a gap, never half. See
// apinrdw/kumora#419. The range ends at the newest built day, which its
// statements therefore find for themselves.
//
// The built span as of `today`, and the built days of `window`, each in day
// order, with `code`'s candles and totals on them: up to 5 days more than the
// window at its start, for the caller to trim.
export const readBuiltRange = Effect.fnUntraced(function* (
  code: StockCode,
  window: InventoryWindow,
  today: WibDate
) {
  const custom = "from" in window
  const back = MOVED_BACK[custom ? "custom" : window.range]
  // ?1 today, ?2 the last day asked for, ?3 a Custom From, empty for a preset
  // and so before every day. Before any build the ends are null, and no day is
  // between them.
  const params = custom ? [today, window.to, window.from] : [today, today, ""]
  const ends =
    "WITH newest AS (SELECT MAX(day) AS day FROM built_days WHERE day <= ?1), " +
    "ends AS (SELECT MIN(?2, day) AS last FROM newest), " +
    `range AS (SELECT MAX(?3, date(last, ${back})) AS first, last FROM ends) `
  const inRange =
    "day BETWEEN (SELECT first FROM range) AND (SELECT last FROM range)"
  // A day of the range is read only when it has a built-days row.
  const built = `day IN (SELECT day FROM built_days WHERE ${inRange})`
  const {
    rows: [[span], builtDays, candles, totals],
  } = yield* (yield* BrokerTotalsDb).batch([
    { sql: SPAN_SQL, params: [today] },
    {
      sql: `${ends}SELECT day, build_version AS buildVersion, built_at AS builtAt, missing_trades AS missingTrades FROM built_days WHERE ${inRange} ORDER BY day`,
      params,
    },
    {
      sql: `${ends}SELECT day, open, high, low, close, volume, value, trades FROM candles WHERE code = ?4 AND ${built} ORDER BY day`,
      params: [...params, code],
    },
    {
      sql: `${ends}SELECT day, broker, investor_type AS investorType, buy_lots AS buyLots, buy_value AS buyValue, sell_lots AS sellLots, sell_value AS sellValue, buy_freq AS buyFreq, sell_freq AS sellFreq FROM totals WHERE code = ?4 AND ${built} ORDER BY day, broker, investor_type`,
      params: [...params, code],
    },
  ])
  return yield* decodeRange({ span, builtDays, candles, totals }).pipe(
    Effect.orDie
  )
})

// One day's summed totals and whether it is built, as readDayTotals reads
// them, with each row's key a stock code or a broker code.
const DayTotalFields = {
  investorType: InvestorType,
  buyValue: Schema.Number,
  sellValue: Schema.Number,
}
const BuiltDay = Schema.Array(Schema.Struct({ day: WibDate }))

const decodeDayByCode = Schema.decodeUnknownEffect(
  Schema.Struct({
    builtDays: BuiltDay,
    totals: Schema.Array(Schema.Struct({ key: StockCode, ...DayTotalFields })),
  })
)
const decodeDayByBroker = Schema.decodeUnknownEffect(
  Schema.Struct({
    builtDays: BuiltDay,
    totals: Schema.Array(Schema.Struct({ key: BrokerCode, ...DayTotalFields })),
  })
)

// One day's totals summed over every row of `column` and investor type, in
// one batch, so a day rebuilt meanwhile reads whole or as a gap: none
// unless `day` is a built day. `column` is a column name, never input.
const readDayTotals = Effect.fnUntraced(function* (
  day: WibDate,
  column: "code" | "broker"
) {
  const {
    rows: [builtDays, totals],
  } = yield* (yield* BrokerTotalsDb).batch([
    { sql: "SELECT day FROM built_days WHERE day = ?", params: [day] },
    {
      sql: `SELECT ${column} AS key, investor_type AS investorType, SUM(buy_value) AS buyValue, SUM(sell_value) AS sellValue FROM totals WHERE day = ? AND day IN (SELECT day FROM built_days WHERE day = ?) GROUP BY ${column}, investor_type ORDER BY ${column}, investor_type`,
      params: [day, day],
    },
  ])
  return { builtDays, totals }
})

// The whole market's day of broker totals, one row per code and investor
// type; undefined unless `day` is a built day. It reads by totals_by_day.
export const readDayTotalsByCode = Effect.fnUntraced(function* (day: WibDate) {
  const read = yield* decodeDayByCode(yield* readDayTotals(day, "code")).pipe(
    Effect.orDie
  )
  if (read.builtDays.length === 0) return undefined
  return read.totals.map(({ key, ...total }) => ({ code: key, ...total }))
})

// The whole market's day of broker totals, one row per broker code and
// investor type over every stock code; undefined unless `day` is a built
// day. It reads by totals_by_day.
export const readDayTotalsByBroker = Effect.fnUntraced(function* (
  day: WibDate
) {
  const read = yield* decodeDayByBroker(
    yield* readDayTotals(day, "broker")
  ).pipe(Effect.orDie)
  if (read.builtDays.length === 0) return undefined
  return read.totals.map(({ key, ...total }) => ({ broker: key, ...total }))
})

const decodeStockTotals = Schema.decodeUnknownEffect(
  Schema.Struct({
    builtDays: Schema.Array(Schema.Struct({ builtAt: Schema.String })),
    totals: Schema.Array(
      Schema.Struct({
        code: StockCode,
        broker: BrokerCode,
        buyLots: Schema.Number,
        buyValue: Schema.Number,
        sellLots: Schema.Number,
        sellValue: Schema.Number,
      })
    ),
  })
)

// Each broker's day in each of `codes`, both investor types summed, and when
// the day was built, in one batch, so both are of one build; undefined unless
// `day` is a built day.
export const readStockTotals = Effect.fnUntraced(function* (
  day: WibDate,
  codes: ReadonlyArray<StockCode>
) {
  const {
    rows: [builtDays, totals],
  } = yield* (yield* BrokerTotalsDb).batch([
    {
      sql: "SELECT built_at AS builtAt FROM built_days WHERE day = ?",
      params: [day],
    },
    {
      sql:
        "SELECT code, broker, SUM(buy_lots) AS buyLots, " +
        "SUM(buy_value) AS buyValue, SUM(sell_lots) AS sellLots, " +
        "SUM(sell_value) AS sellValue FROM totals " +
        "WHERE code IN (SELECT value FROM json_each(?)) AND day = ? " +
        "GROUP BY code, broker",
      params: [JSON.stringify(codes), day],
    },
  ])
  const read = yield* decodeStockTotals({ builtDays, totals }).pipe(
    Effect.orDie
  )
  const [built] = read.builtDays
  return built === undefined
    ? undefined
    : { builtAt: built.builtAt, totals: read.totals }
})
