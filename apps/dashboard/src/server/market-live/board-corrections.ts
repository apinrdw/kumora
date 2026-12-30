// Stockbit's walk correcting the board of a sealed day's trades that only
// Ajaib supplied (issue apinrdw/kumora#1223): Ajaib names no board, and the
// walk's rows do. Each corrected minute's trades, and what the day built from
// them, land in one transaction before the batch's codes.
import {
  type BrokerCodesBatch,
  type RunningTrade,
  type StockCode,
  type Sweep,
  type TradeFields,
  TradeNumber,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { BROKER_TOTALS_DUE, BROKER_TOTALS_STALE } from "./broker-totals.ts"
import { minuteOf } from "./candles.ts"
import { DAY_CLOSE_STALE, Fact, type DayStore, type Sql } from "./day-store.ts"
import { minuteRowsOf } from "./order-flow-build.ts"
import type { SweepBrokersStore } from "./sweep-brokers.ts"
import { TIME_SKEW_MS } from "./tape-backing.ts"

// The boards a walk named before the seal, for the seal to correct by: the
// walk never sends a trade twice. The regular board is what Ajaib's trades
// have already, so it is left out.
const SCHEMA = `CREATE TABLE IF NOT EXISTS walked_boards (
  number INTEGER PRIMARY KEY,
  board TEXT NOT NULL,
  side TEXT NOT NULL
)`

// How many trade numbers a log line names.
const LOGGED = 20

const loggedNumbers = (trades: ReadonlyArray<RunningTrade>) =>
  trades.slice(0, LOGGED).map((trade) => trade.tradeNumber)

const onlyAjaib = (trade: RunningTrade) =>
  trade.feeds.every((feed) => feed === "Ajaib")

// What a walk names of a trade: its board, and the side it has there.
type Named = Pick<TradeFields, "board" | "side">

// A trade before and after its board was corrected.
interface CorrectedTrade {
  readonly held: RunningTrade
  readonly trade: RunningTrade
}

// One minute as a correction left it: its corrected trades, and the sweeps of
// each of their codes, none for a code with no regular-board trade left.
export interface CorrectedMinute {
  readonly minute: number
  readonly trades: ReadonlyArray<CorrectedTrade>
  readonly sweeps: ReadonlyMap<StockCode, ReadonlyArray<Sweep>>
}

export const makeBoardCorrections = Effect.fnUntraced(function* (options: {
  // The trading day's database, shared with the day store.
  readonly sql: Sql
  readonly store: DayStore
  readonly sweepBrokers: SweepBrokersStore
  // The trade without the side its board or auction phase can't have.
  readonly settleSide: (trade: RunningTrade) => Effect.Effect<RunningTrade>
  // Runs once a corrected minute is stored.
  readonly corrected: (minute: CorrectedMinute) => Effect.Effect<void>
}) {
  const { sql, store, sweepBrokers, settleSide } = options
  yield* Effect.sync(() => sql.exec(SCHEMA))

  // The batch's trades with the walk's fields: none of an Ajaib walk's, whose
  // rows name no board of their own.
  const walkedOf = (batch: BrokerCodesBatch) =>
    Effect.sync(() => {
      const walked = new Map<TradeNumber, TradeFields>()
      if (batch.feed !== "Stockbit") return walked
      for (const [tradeNumber, , fields] of batch.rows)
        if (fields !== undefined && fields !== null)
          walked.set(tradeNumber, fields)
      return walked
    })

  // Price, lots and time stay Ajaib's, so where the walk's differ is only
  // logged. Ajaib rounds its times to the second.
  const logDifferences = Effect.fnUntraced(function* (
    trades: ReadonlyArray<RunningTrade>,
    walked: ReadonlyMap<TradeNumber, TradeFields>
  ) {
    const differing = trades.filter((held) => {
      const fields = walked.get(held.tradeNumber)!
      return (
        held.code !== fields.code ||
        held.price !== fields.price ||
        held.lots !== fields.lots ||
        Math.abs(
          DateTime.toEpochMillis(held.time) -
            DateTime.toEpochMillis(fields.time)
        ) > TIME_SKEW_MS
      )
    })
    if (differing.length === 0) return
    yield* Effect.logWarning("Ajaib's trades differ from Stockbit's walk").pipe(
      Effect.annotateLogs({
        trades: differing.length,
        numbers: loggedNumbers(differing),
      })
    )
  })

  // The facts that say what a correction leaves to rebuild, in its own
  // transaction: a batch cut off after it corrects nothing when it is resent.
  const staleFacts = Effect.gen(function* () {
    const totals = yield* store.fact(Fact.brokerTotals)
    const built = totals !== undefined && totals !== BROKER_TOTALS_DUE
    return {
      [Fact.dayClose]: DAY_CLOSE_STALE,
      ...(built ? { [Fact.brokerTotals]: BROKER_TOTALS_STALE } : {}),
    }
  })

  // One minute's corrected trades stored, with the rows of their codes alone
  // and the minute's sweep brokers.
  // A minute at a time, so a batch of 5,000 corrections holds one minute's
  // trades and rows in memory; one cut off half way corrects the rest when it
  // is resent.
  const correctMinute = Effect.fnUntraced(function* (
    minute: number,
    corrected: ReadonlyArray<CorrectedTrade>
  ) {
    const byNumber = new Map(
      corrected.map(({ trade }) => [trade.tradeNumber, trade])
    )
    const codes = new Set(corrected.map(({ trade }) => trade.code))
    const regular = (yield* store.minuteTape(minute))
      .map((trade) => byNumber.get(trade.tradeNumber) ?? trade)
      .filter((trade) => trade.board === "RG")
    const rows = yield* minuteRowsOf(
      minute,
      regular.filter((trade) => codes.has(trade.code)),
      true
    )
    const sweeps = new Map(rows.footprints.map((row) => [row.code, row.sweeps]))
    const emptied = [...codes].filter((code) => !sweeps.has(code))
    const brokers = yield* sweepBrokers.correctedMinute(minute, {
      trades: regular,
      emptied,
    })
    yield* store.writeCorrectedMinute({
      ...rows,
      trades: [...byNumber.values()],
      emptied,
      sweepBrokers: brokers.rows,
      facts: yield* staleFacts,
      alsoWrites: brokers.write,
    })
    yield* options.corrected({ minute, trades: corrected, sweeps })
  })

  // Corrects the sealed day's `trades` that `named` gives another board:
  // whether it corrected any.
  // Decision: Stockbit's walk corrects the board of trades only Ajaib supplied
  // (apps/dashboard/docs/adr/0206-stockbit-s-walk-corrects-the-board-of-ajaib-s-own-trades.md)
  const correctBy = Effect.fnUntraced(function* (
    trades: ReadonlyArray<RunningTrade>,
    named: ReadonlyMap<TradeNumber, Named>
  ) {
    const minutes = new Map<number, Array<CorrectedTrade>>()
    const all: Array<RunningTrade> = []
    for (const held of trades) {
      const { board, side } = named.get(held.tradeNumber)!
      if (held.board === board) continue
      const trade = yield* settleSide({
        ...held,
        board,
        side: held.side === "none" ? side : held.side,
      })
      all.push(trade)
      const minute = yield* minuteOf(trade.time)
      const into = minutes.get(minute) ?? []
      into.push({ held, trade })
      minutes.set(minute, into)
    }
    if (all.length === 0) return false
    for (const [minute, corrected] of minutes)
      yield* correctMinute(minute, corrected)
    yield* sweepBrokers.recomputeLogged
    yield* Effect.logInfo("Boards corrected").pipe(
      Effect.annotateLogs({
        trades: all.length,
        lots: all.reduce((sum, { lots }) => sum + lots, 0),
        numbers: loggedNumbers(all),
      })
    )
    return true
  })

  const heldOnlyByAjaib = (numbers: ReadonlyArray<TradeNumber>) =>
    Effect.map(store.tradesOf(numbers), (trades) => trades.filter(onlyAjaib))

  // Corrects the sealed day by a walk's batch: whether it changed a trade.
  const correct = Effect.fnUntraced(function* (batch: BrokerCodesBatch) {
    const walked = yield* walkedOf(batch)
    if (walked.size === 0) return false
    const trades = yield* heldOnlyByAjaib([...walked.keys()])
    yield* logDifferences(trades, walked)
    return yield* correctBy(trades, walked)
  })

  // Keeps the boards a batch names before the seal.
  const remember = Effect.fnUntraced(function* (batch: BrokerCodesBatch) {
    const named = [...(yield* walkedOf(batch))].filter(
      ([, { board }]) => board !== "RG"
    )
    if (named.length === 0) return
    yield* Effect.sync(() =>
      sql.transaction(() => {
        for (const [number, { board, side }] of named)
          sql.exec(
            "INSERT OR REPLACE INTO walked_boards VALUES (?, ?, ?)",
            Number(number),
            board,
            side
          )
      })
    )
  })

  // Corrects the day just sealed by the boards kept before it, then drops
  // them. Rows are the table's own writes, so they are read back undecoded.
  const correctRemembered = Effect.gen(function* () {
    const named = new Map(
      sql.exec("SELECT number, board, side FROM walked_boards").map((row) => [
        TradeNumber.make(String(row.number)),
        {
          board: String(row.board) as Named["board"],
          side: String(row.side) as Named["side"],
        },
      ])
    )
    if (named.size === 0) return
    yield* correctBy(yield* heldOnlyByAjaib([...named.keys()]), named)
    yield* Effect.sync(() => sql.exec("DELETE FROM walked_boards"))
  })

  return { correct, remember, correctRemembered }
})
