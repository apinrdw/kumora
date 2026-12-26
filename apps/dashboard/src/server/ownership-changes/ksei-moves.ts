// A stock's KSEI moves and the ownership-change reports that account for them
// (spec apinrdw/kumora#1171): both from HoldingsDb, matched on read by
// domain/ksei-moves.ts. Nothing of it is stored, so a filing read later
// accounts for its moves at once. A move none accounts for is a row of its
// own, with the role its holder's newest report states.
import { BrokerCode, type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  accountedMoves,
  type Accounting,
  type FiledTrades,
  isKseiMove,
  type KseiLine,
  unfiledMoves,
} from "@/domain/ksei-moves"
import { HolderKey } from "@/domain/holdings"
import { KseiMoveKey, kseiMoveKey, reportKey } from "@/domain/ownership-changes"
import { throughOf } from "@/lib/daily-holders"

import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { holderKey } from "../holdings/holder-key.ts"

// The most lines read of a stock's KSEI record, Transfers left out, and the most rows of its
// holders' reports, a report's own and its transactions', the newest that
// fit. In the seven months to 26 Dec 2026 one stock had at most 205 moves
// nobody filed (BSML), and at most 2,500 filed transactions (CYBR). Older
// moves than these aren't listed, nor those an unread report could account
// for.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const KSEI_LINES = 5_000
export const FILED_ROWS = 10_000

const Line = Schema.Struct({
  day: WibDate,
  // Its holder's identity within the stock, one line a day.
  identity: Schema.String,
  name: Schema.String,
  move: Schema.Literals(["new", "up", "down", "off list"]),
  change: Schema.Number,
  stakeBefore: Schema.NullOr(Schema.Number),
  stakeNow: Schema.NullOr(Schema.Number),
  held: Schema.NullOr(Schema.Number),
  // The custodians it moved through, largest change first.
  custodians: Schema.fromJsonString(Schema.Array(Schema.String)),
})

// A stock's KSEI move, with what its row shows.
export interface StockMove extends KseiLine {
  readonly identity: string
  readonly name: string
  readonly custodians: ReadonlyArray<string>
}

const StatedRole = Schema.UndefinedOr(
  Schema.Literals(["director-or-commissioner", "neither"])
)
type StatedRole = typeof StatedRole.Type

// A move no filing accounts for, with the role its holder's newest report for
// the stock states: undefined with no report, or where that one states none.
export interface UnfiledMove extends StockMove {
  readonly role: StatedRole
  readonly ksei: KseiRecord
}

const Report = Schema.Struct({
  disclosure: DisclosureKey,
  number: Schema.Number,
  holderKey: Schema.String,
  sharesBefore: Schema.NullOr(Schema.Number),
  sharesAfter: Schema.NullOr(Schema.Number),
})

const Transaction = Schema.Struct({
  disclosure: DisclosureKey,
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

// The brokers KSEI's record names for a filed row it agrees with: all of
// them, and those of each transaction day it tells apart. An `undivided` day
// is one the record agrees with too, through several brokers it can't be told
// among.
export interface ReportedOfRow {
  // The newest day of the record's moves.
  readonly day: WibDate
  readonly all: ReportedBrokers
  readonly byDay: ReadonlyMap<string, ReportedBrokers>
  readonly undivided: ReadonlySet<string>
}

const Stated = Schema.UndefinedOr(Schema.Number)

// A KSEI move no filing accounts for, as the Insider tab lists it. The side
// of New and Off list KSEI doesn't list is undefined, and so is their net
// change: the holder may have held shares below 5%.
export const KseiMoveRow = Schema.Struct({
  kind: Schema.Literal("ksei"),
  key: KseiMoveKey,
  day: WibDate,
  // Its name that day, or its last listing's when off the list.
  holder: Schema.String,
  // Undefined for a name of no word a holder key keeps.
  holderKey: Schema.UndefinedOr(HolderKey),
  // As its newest ownership change states it: KSEI states none.
  role: StatedRole,
  move: Schema.Literals(["new", "up", "down", "off list"]),
  percentBefore: Stated,
  percentAfter: Stated,
  // Shares as KSEI lists them, never adjusted for corporate actions.
  sharesBefore: Stated,
  sharesAfter: Stated,
  netChange: Stated,
  ksei: KseiRecord,
})
export type KseiMoveRow = typeof KseiMoveRow.Type

// The stock's KSEI moves. A line's identity is keyed by the name it was first
// listed under, so its holder key is taken from the day's name, as a
// report's is.
const kseiMovesOf = Effect.fnUntraced(function* (code: StockCode) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `SELECT data_date AS day, holder AS identity, name, move, share_change AS change,
        stake_before AS stakeBefore, stake_now AS stakeNow, through AS custodians,
        (SELECT MAX(h.scripless) FROM above_5_holder h
          WHERE h.data_date = m.data_date AND h.stock_code = m.stock_code
          AND h.holder_name = m.name
          AND h.percentage_hundredths = m.stake_now) AS held
        FROM above_5_move m INDEXED BY above_5_move_by_stock
        WHERE stock_code = ? AND move <> 'transfer'
        ORDER BY data_date DESC, holder
        LIMIT ${KSEI_LINES}`,
      params: [code],
    },
  ])
  const moves: Array<StockMove> = []
  for (const line of yield* decodeRows(Line)(rows)) {
    const move = { ...line, holderKey: yield* holderKey(line.name) }
    if (yield* isKseiMove(move)) moves.push(move)
  }
  return moves
})

const REPORTED = `WITH sized AS (
    SELECT c.day, h.disclosure_key, h.number, h.holder_key,
      h.shares_before, h.shares_after, SUM(1 + (
        SELECT COUNT(*) FROM ownership_change_transaction t
        WHERE t.disclosure_key = h.disclosure_key
          AND t.holder_number = h.number
      )) OVER (
        ORDER BY c.published_at DESC, h.disclosure_key DESC, h.number
      ) AS total, h.director_or_commissioner AS director, ROW_NUMBER() OVER (
        PARTITION BY h.holder_key
        ORDER BY c.published_at DESC, h.disclosure_key DESC, h.number
      ) AS newest
    FROM ownership_change c
    CROSS JOIN ownership_change_holder h USING (disclosure_key)
    WHERE c.stock_code = ?1
      AND h.holder_key IN (SELECT value FROM json_each(?2))
  ), reported AS (SELECT * FROM sized WHERE total <= ${FILED_ROWS})`

const Reporter = Schema.Struct({
  holderKey: Schema.String,
  director: Schema.NullOr(Schema.Number),
  unreadThrough: Schema.NullOr(WibDate),
})

// The stock's reports by the holders of `keys`; and by holder key the newest
// day one past FILED_ROWS was published on, and the role the newest states.
// The role is taken from every report, FILED_ROWS or not, one row a holder:
// from those read alone, a holder whose reports are all past it would have
// none.
const reportsOf = Effect.fnUntraced(function* (
  code: StockCode,
  keys: ReadonlyArray<string>
) {
  const params = [code, JSON.stringify(keys)]
  const [reports = [], transactions = [], reporters = []] =
    yield* (yield* HoldingsDb).batch([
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
      {
        sql: `${REPORTED} SELECT holder_key AS holderKey,
        MAX(CASE WHEN newest = 1 THEN director END) AS director,
        MAX(CASE WHEN total > ${FILED_ROWS} THEN day END) AS unreadThrough
        FROM sized GROUP BY holder_key`,
        params,
      },
    ])
  const own = new Map<string, Array<typeof Transaction.Type>>()
  for (const each of yield* decodeRows(Transaction)(transactions)) {
    const key = yield* reportKey(each.disclosure, each.holderNumber)
    const held = own.get(key)
    if (held === undefined) own.set(key, [each])
    else held.push(each)
  }
  const unreadThrough = new Map<string, WibDate>()
  const roles = new Map<string, StatedRole>()
  for (const each of yield* decodeRows(Reporter)(reporters)) {
    if (each.unreadThrough !== null)
      unreadThrough.set(each.holderKey, each.unreadThrough)
    if (each.director !== null)
      roles.set(
        each.holderKey,
        each.director === 1 ? "director-or-commissioner" : "neither"
      )
  }
  return {
    reports: (yield* Effect.forEach(
      yield* decodeRows(Report)(reports),
      (report) =>
        Effect.map(reportKey(report.disclosure, report.number), (row) => ({
          ...report,
          row,
          transactions: own.get(row) ?? [],
        }))
    )) satisfies ReadonlyArray<FiledTrades>,
    unreadThrough,
    roles,
  }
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
// which of them the day's trades went through isn't told, and the day is
// `undivided`.
const reportedByDay = Effect.fnUntraced(function* ({
  moves,
  byDay,
  whole,
}: Accounting<StockMove>) {
  const through = (each: ReadonlyArray<StockMove>) =>
    throughOf(each.flatMap(({ custodians }) => custodians))
  const all = whole ? yield* through(moves) : []
  const reported = new Map<string, ReportedBrokers>()
  const undivided = new Set<string>()
  for (const [day, agreeing] of byDay) {
    const own = yield* through(agreeing)
    if (own.length === 1 || (own.length > 1 && agreeing.length === 1))
      reported.set(day, own)
    else if (all.length === 1) reported.set(day, all)
    else if (whole || own.length > 0) undivided.add(day)
  }
  return { byDay: reported, undivided }
})

const percentOf = (hundredths: number | null) =>
  Effect.succeed(hundredths === null ? undefined : hundredths / 100)

const isHolderKey = Schema.is(HolderKey)

// `unfiled` as the tab lists it.
export const kseiMoveRow = Effect.fnUntraced(function* (unfiled: UnfiledMove) {
  const { day, identity, name, holderKey: key, move, change, held } = unfiled
  const row = {
    kind: "ksei" as const,
    key: yield* kseiMoveKey(day, identity),
    day,
    holder: name,
    holderKey: isHolderKey(key) ? key : undefined,
    role: unfiled.role,
    move,
    percentBefore: yield* percentOf(unfiled.stakeBefore),
    percentAfter: yield* percentOf(unfiled.stakeNow),
    ksei: unfiled.ksei,
  }
  if (move === "new" || move === "off list")
    return KseiMoveRow.make({
      ...row,
      // Its whole holding, listed on one side alone.
      sharesBefore: move === "new" ? undefined : -change,
      sharesAfter: move === "new" ? change : undefined,
      netChange: undefined,
    })
  return KseiMoveRow.make({
    ...row,
    sharesBefore: held === null ? undefined : held - change,
    sharesAfter: held ?? undefined,
    netChange: change,
  })
})

// KSEI's record of each of `code`'s filed rows it agrees with and the row's
// reported brokers, by its report key, and the KSEI moves no filing accounts
// for:
// matched over the whole stock, so a page never lists a move that a filing
// on another accounts for.
export const stockKseiRecords = Effect.fn("stockKseiRecords")(function* (
  code: StockCode
) {
  const moves = yield* kseiMovesOf(code)
  const filed = new Map<
    string,
    { readonly ksei: KseiRecord; readonly reported: ReportedOfRow }
  >()
  let unfiled: ReadonlyArray<UnfiledMove> = []
  if (moves.length > 0) {
    const { reports, unreadThrough, roles } = yield* reportsOf(code, [
      ...new Set(moves.map((move) => move.holderKey)),
    ])
    const accounted = yield* accountedMoves(moves, reports)
    for (const [report, accounting] of accounted) {
      const ksei = yield* recordOf(accounting.moves)
      filed.set(report.row, {
        ksei,
        reported: {
          day: ksei.day,
          all: ksei.brokers,
          ...(yield* reportedByDay(accounting)),
        },
      })
    }
    unfiled = yield* Effect.forEach(
      yield* unfiledMoves(
        moves,
        [...accounted.values()].map((accounting) => accounting.moves),
        unreadThrough
      ),
      (move) =>
        Effect.map(recordOf([move]), (ksei) => ({
          ...move,
          role: roles.get(move.holderKey),
          ksei,
        }))
    )
  }
  return { filed, unfiled }
})
