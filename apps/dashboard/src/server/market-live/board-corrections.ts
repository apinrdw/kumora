// Stockbit's walk correcting the board of a sealed day's trades that only
// Ajaib supplied (issue apinrdw/kumora#1223). Ajaib names no board, so its
// negotiated trades count as regular until the walk, whose rows name it, comes
// by. Each batch's corrected trades, and what the day built from them, land in
// one transaction before the batch's codes.
import {
  type BrokerCodesBatch,
  type RunningTrade,
  type StockCode,
  type Sweep,
  type TradeFields,
  type TradeNumber,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import type { FootprintRow, StoredCandle } from "./candles.ts"
import { BROKER_TOTALS_DUE, BROKER_TOTALS_STALE } from "./broker-totals.ts"
import { DAY_CLOSE_STALE, Fact, type DayStore } from "./day-store.ts"
import { minuteRowsOf } from "./order-flow-build.ts"
import type { SweepBrokersStore } from "./sweep-brokers.ts"
import { TIME_SKEW_MS, minuteFloor } from "./tape-backing.ts"

// How many trade numbers a log line names.
const LOGGED = 20

const loggedNumbers = (trades: ReadonlyArray<RunningTrade>) =>
  trades.slice(0, LOGGED).map((trade) => trade.tradeNumber)

const minuteOf = (trade: RunningTrade) =>
  minuteFloor(DateTime.toEpochMillis(trade.time))

// One code's minute as a correction left it: its sweeps, none when it has no
// regular-board trade left.
interface CorrectedSweeps {
  readonly code: StockCode
  readonly minute: number
  readonly sweeps: ReadonlyArray<Sweep>
}

// What a batch corrected.
export interface Corrected {
  readonly trades: ReadonlyMap<TradeNumber, RunningTrade>
  readonly minutes: ReadonlyArray<CorrectedSweeps>
}

export const makeBoardCorrections = (options: {
  readonly store: DayStore
  readonly sweepBrokers: SweepBrokersStore
  // The trade without the side its board or auction phase can't have.
  readonly settleSide: (trade: RunningTrade) => Effect.Effect<RunningTrade>
}) => {
  const { store, sweepBrokers, settleSide } = options

  // The batch's trades that only Ajaib supplied, each with the walk's fields.
  const ajaibOnly = Effect.fnUntraced(function* (batch: BrokerCodesBatch) {
    const walked = new Map<TradeNumber, TradeFields>()
    for (const [tradeNumber, , fields] of batch.rows)
      if (fields !== undefined && fields !== null)
        walked.set(tradeNumber, fields)
    if (walked.size === 0) return []
    return (yield* store.tradesOf([...walked.keys()]))
      .filter((trade) => trade.feeds.every((feed) => feed === "Ajaib"))
      .map((trade) => [trade, walked.get(trade.tradeNumber)!] as const)
  })

  // The walk names the board, and the side the board decides; the rest stays
  // Ajaib's, so where the two differ on it is only logged. Ajaib rounds its
  // times to the second.
  const logDifferences = Effect.fnUntraced(function* (
    pairs: Effect.Success<ReturnType<typeof ajaibOnly>>
  ) {
    const differing = pairs.filter(
      ([held, walked]) =>
        held.code !== walked.code ||
        held.price !== walked.price ||
        held.lots !== walked.lots ||
        Math.abs(
          DateTime.toEpochMillis(held.time) -
            DateTime.toEpochMillis(walked.time)
        ) > TIME_SKEW_MS
    )
    if (differing.length === 0) return
    yield* Effect.logWarning("Ajaib's trades differ from Stockbit's walk").pipe(
      Effect.annotateLogs({
        trades: differing.length,
        numbers: loggedNumbers(differing.map(([held]) => held)),
      })
    )
  })

  // One corrected minute's rows: those of its corrected codes alone, and the
  // whole market's sweep brokers.
  const minuteOfCorrected = Effect.fnUntraced(function* (
    minute: number,
    codes: ReadonlySet<StockCode>,
    corrected: ReadonlyMap<TradeNumber, RunningTrade>
  ) {
    const trades = (yield* store.minuteTape(minute))
      .map((trade) => corrected.get(trade.tradeNumber) ?? trade)
      .filter((trade) => trade.board === "RG")
    const rows = yield* minuteRowsOf(
      minute,
      trades.filter((trade) => codes.has(trade.code)),
      true
    )
    const left = new Map(rows.footprints.map((row) => [row.code, row]))
    const emptied = [...codes].filter((code) => !left.has(code))
    return {
      rows,
      emptied: emptied.map((code) => ({ code, minute })),
      sweeps: [...codes].map((code) => ({
        code,
        minute,
        sweeps: left.get(code)?.sweeps ?? [],
      })),
      writeSweepBrokers: yield* sweepBrokers.correctedMinute(minute, {
        trades,
        emptied,
      }),
    }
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

  // Corrects the sealed day's trades that `batch` names another board for.
  // Decision: Stockbit's walk corrects the board of trades only Ajaib supplied
  // (apps/dashboard/docs/adr/0206-stockbit-s-walk-corrects-the-board-of-ajaib-s-own-trades.md)
  const correct = Effect.fnUntraced(function* (batch: BrokerCodesBatch) {
    const pairs = batch.feed === "Stockbit" ? yield* ajaibOnly(batch) : []
    yield* logDifferences(pairs)
    const trades = new Map<TradeNumber, RunningTrade>()
    const codesOf = new Map<number, Set<StockCode>>()
    for (const [held, walked] of pairs) {
      if (held.board === walked.board) continue
      const trade = yield* settleSide({
        ...held,
        board: walked.board,
        side: held.side === "none" ? walked.side : held.side,
      })
      trades.set(trade.tradeNumber, trade)
      const minute = yield* minuteOf(trade)
      const codes = codesOf.get(minute) ?? new Set()
      codesOf.set(minute, codes.add(trade.code))
    }
    if (trades.size === 0) return undefined
    const candles: Array<StoredCandle> = []
    const footprints: Array<FootprintRow> = []
    const emptied: Array<{ code: StockCode; minute: number }> = []
    const minutes: Array<CorrectedSweeps> = []
    const brokerWrites: Array<() => void> = []
    for (const [minute, codes] of codesOf) {
      const built = yield* minuteOfCorrected(minute, codes, trades)
      candles.push(...built.rows.candles)
      footprints.push(...built.rows.footprints)
      emptied.push(...built.emptied)
      minutes.push(...built.sweeps)
      brokerWrites.push(built.writeSweepBrokers)
    }
    yield* store.writeCorrectedBoards({
      trades: [...trades.values()],
      candles,
      footprints,
      emptied,
      facts: yield* staleFacts,
      alsoWrites: () => {
        for (const write of brokerWrites) write()
      },
    })
    yield* Effect.logInfo("Boards corrected").pipe(
      Effect.annotateLogs({
        trades: trades.size,
        lots: [...trades.values()].reduce((sum, { lots }) => sum + lots, 0),
        numbers: loggedNumbers([...trades.values()]),
      })
    )
    return { trades, minutes } satisfies Corrected
  })

  return { correct }
}
