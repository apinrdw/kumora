// A code's standout sweeps, as the trading-day object decides them live
// (apps/dashboard/src/server/market-live/sweep-alerts.ts).
import { marketNow, wibTime } from "./clock"
import { stockbitTradeToday } from "./stockbit"

// The sweeps a side holds before it stands out, as `WARM_UP` in
// apps/dashboard/src/server/market-live/sweep-alerts.ts.
export const WARM_UP = 100

// `code`'s trades: a warm-up of WARM_UP buy sweeps of 1 to 100 lots, each
// between two-lot sells, so every trade is a sweep of its own; then, a second
// later and each after a one-lot sell, buy sweeps of 95, 97 and 99 lots,
// which reach its top 10%, 5% and 1%; and a trade the second after, which
// closes theirs. No sell stands out: the one-lot sells are under the two
// lots of every earlier sell.
export const standingOut = (code: string, base: number) => {
  const now = marketNow()
  const [warmAt, standoutAt, laterAt] = [now - 2_000, now - 1_000, now].map(
    wibTime
  )
  const trade = (
    seq: number,
    time: string,
    lot: number,
    type: "BUY" | "SELL"
  ) =>
    stockbitTradeToday({
      seq: base + seq,
      time,
      ticker: code,
      price: 500,
      lot,
      type,
    })
  const warm = Array.from({ length: WARM_UP }, (_, index) => [
    trade(index * 2 + 1, warmAt!, index + 1, "BUY"),
    trade(index * 2 + 2, warmAt!, 2, "SELL"),
  ]).flat()
  const standoutLots = [95, 97, 99] as const
  const standouts = standoutLots.flatMap((lot, index) => [
    trade(1_000 + index * 2, standoutAt!, 1, "SELL"),
    trade(1_001 + index * 2, standoutAt!, lot, "BUY"),
  ])
  return [...warm, ...standouts, trade(1_100, laterAt!, 1, "SELL")]
}
