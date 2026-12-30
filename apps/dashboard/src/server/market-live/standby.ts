// Ajaib's live trades standing by for Stockbit's: a trade only Ajaib has sent
// is held here, out of the day, until Stockbit's trades stop (issue
// apinrdw/kumora#1222). Everything runs under the trading day's permit.
//
// Decision: Ajaib's live trades enter only after 5 s without Stockbit's
// (apps/dashboard/docs/adr/0205-ajaib-s-live-trades-stand-by-for-stockbit-s.md)
import {
  TradeNumberOrder,
  tradeNumberValue,
  type RunningTrade,
  type TradeNumber,
  type TradeNumberValue,
} from "@workspace/relay"
import { Clock, Effect } from "effect"

// How long Ajaib's trades run ahead of Stockbit's before they enter.
const TAKEOVER_WAIT = 5_000

// The most trades held, the oldest arrivals dropped first. Stockbit has run
// about 17 minutes behind Ajaib (apinrdw/kumora#239); at 2026-12-29's 35
// trades a second that is about 36,000.
const HELD_LIMIT = 40_000

interface Held {
  readonly trade: RunningTrade
  readonly number: TradeNumberValue
  readonly arrived: number
}

export const makeStandby = Effect.sync(() => {
  // By trade number, oldest arrival first.
  const held = new Map<TradeNumber, Held>()
  let inUse = false
  // The highest live trade number Stockbit sent, and when it last sent one.
  let stockbitHighest: TradeNumberValue | undefined
  let stockbitAt: number | undefined
  // The highest number held since Ajaib last stood by.
  let heldHighest: TradeNumberValue | undefined
  // Since when Ajaib has been ahead with no trade from Stockbit.
  let aheadSince: number | undefined

  // Only a number past Stockbit's highest says Stockbit stopped: Ajaib's copy
  // of an older trade may just be late.
  const measure = (now: number) => {
    const ahead =
      heldHighest !== undefined &&
      (stockbitHighest === undefined || heldHighest > stockbitHighest)
    aheadSince = ahead ? (aheadSince ?? now) : undefined
  }

  // Stockbit sent live `trades`: Ajaib stands by again.
  const stockbitSent = Effect.fnUntraced(function* (
    trades: ReadonlyArray<RunningTrade>
  ) {
    if (trades.length === 0) return
    const now = yield* Clock.currentTimeMillis
    for (const trade of trades) {
      const number = yield* tradeNumberValue(trade.tradeNumber)
      if (stockbitHighest === undefined || number > stockbitHighest)
        stockbitHighest = number
    }
    stockbitAt = now
    inUse = false
    aheadSince = undefined
    measure(now)
  })

  // Holds a trade the day lacks, which only Ajaib sent.
  const hold = Effect.fnUntraced(function* (trade: RunningTrade) {
    const now = yield* Clock.currentTimeMillis
    const number = yield* tradeNumberValue(trade.tradeNumber)
    held.set(trade.tradeNumber, { trade, number, arrived: now })
    if (held.size > HELD_LIMIT) held.delete(held.keys().next().value!)
    if (heldHighest === undefined || number > heldHighest) heldHighest = number
    measure(now)
  })

  const copyOf = (tradeNumber: TradeNumber) =>
    Effect.sync(() => held.get(tradeNumber)?.trade)

  const drop = (tradeNumber: TradeNumber) =>
    Effect.sync(() => void held.delete(tradeNumber))

  // When Ajaib's trades enter unless Stockbit sends one first, in epoch ms;
  // none while they stand by with nothing newer than Stockbit's, or are in
  // use already.
  const due = Effect.sync(() =>
    inUse || aheadSince === undefined ? undefined : aheadSince + TAKEOVER_WAIT
  )

  // Puts Ajaib's trades in use and hands over the held ones that enter, by
  // trade number. One Stockbit skipped while it was sending stays out: its
  // backfill was asked for it.
  const takeOver = Effect.sync((): ReadonlyArray<RunningTrade> => {
    const entering = [...held.values()].filter(
      ({ number, arrived }) =>
        stockbitHighest === undefined ||
        stockbitAt === undefined ||
        number > stockbitHighest ||
        arrived > stockbitAt - TAKEOVER_WAIT
    )
    held.clear()
    heldHighest = undefined
    aheadSince = undefined
    inUse = true
    return entering
      .map(({ trade }) => trade)
      .sort((a, b) => TradeNumberOrder(a.tradeNumber, b.tradeNumber))
  })

  return {
    stockbitSent,
    hold,
    copyOf,
    drop,
    due,
    takeOver,
    // Whether Ajaib's trades enter the day without a wait.
    inUse: Effect.sync(() => inUse),
  }
})
