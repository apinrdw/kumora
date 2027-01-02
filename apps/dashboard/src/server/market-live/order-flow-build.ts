// A minute's candles and footprint rows (cells and sweeps) worked out from its
// stored trades, the same rows the live day writes (candles.ts): a walked
// day's, built at its seal, and a sealed day's corrected minute
// (board-corrections.ts).
import { DateTime, Effect } from "effect"
import { MINUTE_MS, type RunningTrade } from "@workspace/relay"

import {
  figuresOfTrades,
  type FootprintRow,
  type StoredCandle,
} from "./candles.ts"
import { Fact, type BuiltMinute, type DayStore } from "./day-store.ts"
import { addTrade, noCells } from "./footprint-cells.ts"
import { regroupMinute, type CodeMinute } from "./minute-regroup.ts"

// One stock's footprint row from its trades and sweeps in one minute.
const footprintRow = Effect.fnUntraced(function* (
  minute: number,
  { code, trades, sweeps }: CodeMinute
) {
  const cells = yield* noCells
  let lastTrade = -1n
  for (const trade of trades) {
    yield* addTrade(cells, trade)
    const number = BigInt(trade.tradeNumber)
    if (number > lastTrade) lastTrade = number
  }
  return { code, minute, cells, sweeps, lastTrade } satisfies FootprintRow
})

// The minute before the earliest that holds one of `trades`: where a build's
// progress moves back to for them.
export const minuteBefore = (trades: ReadonlyArray<RunningTrade>) =>
  Effect.sync(() => {
    let earliest = Infinity
    for (const trade of trades)
      earliest = Math.min(earliest, DateTime.toEpochMillis(trade.time))
    return Math.floor(earliest / MINUTE_MS) * MINUTE_MS - MINUTE_MS
  })

// The rows of one minute that its regular-board `trades` make, a code each.
export const minuteRowsOf = Effect.fnUntraced(function* (
  minute: number,
  trades: ReadonlyArray<RunningTrade>
) {
  const footprints: Array<FootprintRow> = []
  const candles: Array<StoredCandle> = []
  for (const codeMinute of yield* regroupMinute(trades)) {
    footprints.push(yield* footprintRow(minute, codeMinute))
    const figures = yield* figuresOfTrades(codeMinute.trades)
    if (figures !== undefined)
      candles.push({ code: codeMinute.code, minute, figures })
  }
  return { minute, candles, footprints } satisfies BuiltMinute
})

// Decision: a walked day's seal builds a bounded share per alarm, its totals in their own
// (apps/dashboard/docs/adr/0211-a-walked-day-s-seal-builds-a-bounded-share-per-alarm.md)
const WALK_BUILD_TRADES_PER_RUN = 100_000

// A walked day's candles, footprints and sweeps are built from its
// tape at its seal, from its first minute: its trades came out of time order,
// so the candle book would reread a stored minute for nearly each. The build
// goes minute by minute, each minute's whole rows and the build's progress in
// one transaction, and holds one minute's trades at a time. A run starts at
// the minute after the build's progress and stops after the one that brings it
// to WALK_BUILD_TRADES_PER_RUN trades; whether the build ended. See spec
// apinrdw/kumora#437, "A History walk day becomes a recorded day".
export const buildWalkedDay = Effect.fnUntraced(function* (store: DayStore) {
  const span = yield* store.orderFlowMinutes
  if (span === undefined) return true
  const reached = yield* store.fact(Fact.walkBuilt)
  const from =
    reached === undefined
      ? span.first
      : Math.max(span.first, Number(reached) + MINUTE_MS)
  let read = 0
  for (let minute = from; minute <= span.last; minute += MINUTE_MS) {
    if (read >= WALK_BUILD_TRADES_PER_RUN) return false
    const trades = yield* store.minuteTrades(minute)
    read += trades.length
    const built = yield* minuteRowsOf(minute, trades)
    if (built.footprints.length > 0) yield* store.writeBuiltMinute(built)
  }
  return true
})

// Decision: a walked day's seal builds a bounded share per alarm, its totals in their own
// (apps/dashboard/docs/adr/0211-a-walked-day-s-seal-builds-a-bounded-share-per-alarm.md)
//
// The fact a walk batch's `trades` are written with: the build's progress
// moved back before the earliest minute one the tape lacks falls in; none
// while the build is still to start, or when the tape holds them all. A walk
// that sends stored trades again changes no minute, and would otherwise undo
// each run as it lands.
export const walkBuildMovedBack = Effect.fnUntraced(function* (
  store: DayStore,
  trades: ReadonlyArray<RunningTrade>
) {
  const none: Readonly<Record<string, string>> = {}
  const reached = yield* store.fact(Fact.walkBuilt)
  if (reached === undefined || trades.length === 0) return none
  const held = new Set(
    (yield* store.tradesOf(trades.map((trade) => trade.tradeNumber))).map(
      (trade) => trade.tradeNumber
    )
  )
  const added = trades.filter((trade) => !held.has(trade.tradeNumber))
  if (added.length === 0) return none
  const before = yield* minuteBefore(added)
  return { [Fact.walkBuilt]: String(Math.min(Number(reached), before)) }
})
