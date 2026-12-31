# The live tape holds the newest 10,000 trades

The tape in the trading day's memory holds the newest 10,000 trades, the most Market Live Waves' tape kept, and a restarted object reloads them from the day store. An older trade is still deduped, counted in its candle and merged, since the candle book holds it, but viewers aren't sent it.

The bound still holds now that Market Live Waves' tape is gone and Market Ocean shows no Running trades (spec apinrdw/kumora#996): the object still sends viewers the tape's trades, a snapshot's newest 200 and each delta's arrivals, because Market Ocean's map counts its flow from them (`applyTrades` in `apps/dashboard/src/lib/bubbles.ts`).

Sites:

- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#157
