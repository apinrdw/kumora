// A stock's KSEI moves and the ownership-change reports that account for them
// (spec apinrdw/kumora#1171): both from HoldingsDb, matched on read by
// domain/ksei-moves.ts. Nothing of it is stored, so a filing read later
// accounts for its moves at once.
import { BrokerCode, type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  accountedMoves,
  type Accounting,
  type FiledTrades,
  isKseiMove,
  type KseiLine,
} from "@/domain/ksei-moves"
import { throughOf } from "@/lib/daily-holders"

import { decodeRows } from "../d1.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { holderKey } from "../holdings/holder-key.ts"

// The most lines read of a stock's KSEI record, and the most rows of its
// holders' reports, a report's own and its transactions', the newest that
// fit. In the seven months to 26 Dec 2026 one stock had at most 205 moves
// nobody filed (BSML), and at most 2,500 filed transactions (CYBR).
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const KSEI_LINES = 5_000
export const FILED_ROWS = 10_000

const Line = Schema.Struct({
  day: WibDate,
  name: Schema.String,
  move: Schema.Literals(["new", "up", "down", "transfer", "off list"]),
  change: Schema.Number,
  stakeBefore: Schema.NullOr(Schema.Number),
  stakeNow: Schema.NullOr(Schema.Number),
  held: Schema.NullOr(Schema.Number),
  // The custodians it moved through, largest change first.
  custodians: Schema.fromJsonString(Schema.Array(Schema.String)),
})

interface StockMove extends KseiLine {
  readonly custodians: ReadonlyArray<string>
}

const Report = Schema.Struct({
  disclosure: Schema.String,
  number: Schema.Number,
  holderKey: Schema.String,
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
})

const Transaction = Schema.Struct({
  disclosure: Schema.String,
  holderNumber: Schema.Number,
  kind: Schema.Literals(["buy", "sell", "other"]),
  shares: Schema.NullOr(Schema.Number),
  date: Schema.NullOr(Schema.String),
})

// The brokers shares moved through in KSEI's record, "custodian" for those
// with no code.
export const ReportedBrokers = Schema.Array(
  Schema.Union([BrokerCode, Schema.Literal("custodian")])
)
export type ReportedBrokers = typeof ReportedBrokers.Type

// What KSEI's record says of a filed row it agrees with: the newest day of
// the moves the row accounts for, and the brokers of them all, largest
// change first.
export const KseiRecord = Schema.Struct({
  day: WibDate,
  brokers: ReportedBrokers,
})
type KseiRecord = typeof KseiRecord.Type

// The stock's KSEI moves. A line's identity is keyed by the name it was first
// listed under, so its holder key is taken from the day's name, as a
// report's is.
const kseiMovesOf = Effect.fnUntraced(function* (code: StockCode) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT data_date AS day, name, move, share_change AS change,
        stake_before AS stakeBefore, stake_now AS stakeNow, through AS custodians,
        (SELECT MAX(h.scripless) FROM above_5_holder h
          WHERE h.data_date = m.data_date AND h.stock_code = m.stock_code
          AND h.holder_name = m.name
          AND h.percentage_hundredths = m.stake_now) AS held
        FROM above_5_move m INDEXED BY above_5_move_by_stock
        WHERE stock_code = ? ORDER BY data_date DESC, holder
        LIMIT ${KSEI_LINES}`,
      params: [code],
    },
  ])
  const moves: Array<StockMove> = []
  for (const { name, ...line } of yield* decodeRows(Line)(rows)) {
    const move = { ...line, holderKey: yield* holderKey(name) }
    if (yield* isKseiMove(move)) moves.push(move)
  }
  return moves
})

const REPORTED = `WITH sized AS (
    SELECT h.disclosure_key, h.number, h.holder_key, h.shares_before,
      h.shares_after, SUM(1 + (
        SELECT COUNT(*) FROM ownership_change_transaction t
        WHERE t.disclosure_key = h.disclosure_key
          AND t.holder_number = h.number
      )) OVER (
        ORDER BY c.published_at DESC, h.disclosure_key DESC, h.number
      ) AS total
    FROM ownership_change c
    CROSS JOIN ownership_change_holder h USING (disclosure_key)
    WHERE c.stock_code = ?1
      AND h.holder_key IN (SELECT value FROM json_each(?2))
  ), reported AS (SELECT * FROM sized WHERE total <= ${FILED_ROWS})`

const rowKey = (disclosure: string, number: number) => `${disclosure} ${number}`

// The stock's reports by the holders of `keys`.
const reportsOf = Effect.fnUntraced(function* (
  code: StockCode,
  keys: ReadonlyArray<string>
) {
  const params = [code, JSON.stringify(keys)]
  const [reports = [], transactions = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `${REPORTED} SELECT disclosure_key AS disclosure, number,
        holder_key AS holderKey, shares_before AS sharesBefore,
        shares_after AS sharesAfter FROM reported`,
      params,
    },
    {
      sql: `${REPORTED} SELECT t.disclosure_key AS disclosure,
        t.holder_number AS holderNumber, t.kind, t.shares, t.date
        FROM reported r CROSS JOIN ownership_change_transaction t
        ON t.disclosure_key = r.disclosure_key AND t.holder_number = r.number`,
      params,
    },
  ])
  const own = new Map<string, Array<typeof Transaction.Type>>()
  for (const each of yield* decodeRows(Transaction)(transactions)) {
    const key = rowKey(each.disclosure, each.holderNumber)
    const held = own.get(key)
    if (held === undefined) own.set(key, [each])
    else held.push(each)
  }
  return (yield* decodeRows(Report)(reports)).map((report) => {
    const row = rowKey(report.disclosure, report.number)
    return { ...report, row, transactions: own.get(row) ?? [] }
  }) satisfies ReadonlyArray<FiledTrades>
})

const recordOf = Effect.fnUntraced(function* (moves: ReadonlyArray<StockMove>) {
  const largestFirst = [...moves].sort(
    (a, b) => Math.abs(b.change) - Math.abs(a.change)
  )
  return {
    day: moves.map(({ day }) => day).reduce((a, b) => (a > b ? a : b)),
    brokers: yield* throughOf(
      largestFirst.flatMap(({ custodians }) => custodians)
    ),
  } satisfies KseiRecord
})

// The reported broker of each transaction day of a report that has one: the
// brokers of the one move the day agrees with, or the one broker of the
// several it does; else the one broker of every move, where the report's
// whole total agrees with them. Several brokers of several moves name none:
// which of them the day's trades went through isn't told.
const reportedByDay = Effect.fnUntraced(function* ({
  moves,
  byDay,
  whole,
}: Accounting<StockMove>) {
  const through = (each: ReadonlyArray<StockMove>) =>
    throughOf(each.flatMap(({ custodians }) => custodians))
  const all = whole ? yield* through(moves) : []
  const reported = new Map<string, ReportedBrokers>()
  for (const [day, agreeing] of byDay) {
    const own = yield* through(agreeing)
    if (own.length === 1 || (own.length > 1 && agreeing.length === 1))
      reported.set(day, own)
    else if (all.length === 1) reported.set(day, all)
  }
  return reported
})

// KSEI's record of each of `code`'s filed rows it agrees with, and the
// reported brokers of the row's transaction days, by the row's disclosure and
// holder number.
export const stockKseiRecords = Effect.fn("stockKseiRecords")(function* (
  code: StockCode
) {
  const moves = yield* kseiMovesOf(code)
  const records = new Map<string, KseiRecord>()
  const brokers = new Map<string, ReadonlyMap<string, ReportedBrokers>>()
  if (moves.length > 0) {
    const reports = yield* reportsOf(code, [
      ...new Set(moves.map((move) => move.holderKey)),
    ])
    for (const [report, accounted] of yield* accountedMoves(moves, reports)) {
      records.set(report.row, yield* recordOf(accounted.moves))
      brokers.set(report.row, yield* reportedByDay(accounted))
    }
  }
  return {
    recordOf: (disclosure: string, number: number) =>
      records.get(rowKey(disclosure, number)),
    brokersOf: (disclosure: string, number: number) =>
      brokers.get(rowKey(disclosure, number)),
  }
})
