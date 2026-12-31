// A minute's candles and footprint rows (cells and sweeps) worked out from its
// stored trades, the same rows the live day writes (candles.ts): a walked
// day's, built at its seal, and a sealed day's corrected minute
// (board-corrections.ts).
import { Effect } from "effect"
import { MINUTE_MS, type RunningTrade } from "@workspace/relay"

import {
  figuresOfTrades,
  type FootprintRow,
  type StoredCandle,
} from "./candles.ts"
import type { BuiltMinute, DayStore } from "./day-store.ts"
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

// A walked day's candles, footprints and sweeps are built from its
// tape at its seal, from its first minute: its trades came out of time order,
// so the candle book would reread a stored minute for nearly each. The build
// goes minute by minute, each minute's whole rows in one transaction, and
// holds one minute's trades at a time. A seal that dies rebuilds it whole, to
// the same rows. See spec apinrdw/kumora#437, "A History walk day becomes a
// recorded day".
export const buildWalkedDay = Effect.fnUntraced(function* (store: DayStore) {
  const span = yield* store.orderFlowMinutes
  if (span === undefined) return
  for (let minute = span.first; minute <= span.last; minute += MINUTE_MS) {
    const built = yield* minuteRowsOf(minute, yield* store.minuteTrades(minute))
    if (built.footprints.length > 0) yield* store.writeBuiltMinute(built)
  }
})
