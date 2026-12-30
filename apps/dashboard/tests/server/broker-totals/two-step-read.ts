// Broker inventory's range read as it was before apinrdw/kumora#1295: the
// range's days are asked for by date, so a caller reads the built span first.
// inventory-one-batch.test.ts holds the one-batch read to it, and the build's
// tests read a day back with it.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { BrokerTotalsDb, type readBuiltRange } from "@/server/broker-totals/db"

type BuiltRange = Effect.Success<ReturnType<typeof readBuiltRange>>

const BUILT_IN_RANGE =
  "day BETWEEN ? AND ? AND day IN (SELECT day FROM built_days WHERE day BETWEEN ? AND ?)"

// The built days of from..to, each in day order, with `code`'s candles and
// totals on them.
export const readBrokerTotals = Effect.fnUntraced(function* (
  code: StockCode,
  from: WibDate,
  to: WibDate
) {
  const range = [from, to, from, to]
  const { rows } = yield* (yield* BrokerTotalsDb).batch([
    {
      sql: "SELECT day, build_version AS buildVersion, built_at AS builtAt, missing_trades AS missingTrades FROM built_days WHERE day BETWEEN ? AND ? ORDER BY day",
      params: [from, to],
    },
    {
      sql: `SELECT day, open, high, low, close, volume, value, trades FROM candles WHERE code = ? AND ${BUILT_IN_RANGE} ORDER BY day`,
      params: [code, ...range],
    },
    {
      sql: `SELECT day, broker, investor_type AS investorType, buy_lots AS buyLots, buy_value AS buyValue, sell_lots AS sellLots, sell_value AS sellValue, buy_freq AS buyFreq, sell_freq AS sellFreq FROM totals WHERE code = ? AND ${BUILT_IN_RANGE} ORDER BY day, broker, investor_type`,
      params: [code, ...range],
    },
  ])
  // SQLite's rows have no prototype, which a deep comparison tells apart.
  const [builtDays, candles, totals] = rows.map((table) =>
    table.map((row) => ({ ...row }))
  )
  return { builtDays, candles, totals } as unknown as Omit<BuiltRange, "span">
})
