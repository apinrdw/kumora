# A Day close is kept at the seal, in a D1 of its own

Market Summary measures every code's change against the exchange's own previous close, long after the day sealed. Nothing kept that: the trading-day object's `Bubbles` answer 404s after midnight WIB and the day moves to R2 after ten trading days, and BrokerTotalsDb's `candles` hold the regular board only, carry no previous close and exist only once a day is built. So at the seal, before the day index's row, the trading day writes its Day close: one row per traded stock code from its last regular-board `liveprice` frame (last, the exchange's previous close, open, high, low, and value, volume and frequency over every board) and its candles (the regular-board value), plus one `sealed_days` row with IHSG's close that day. A seal run again replaces the day's rows in one batch, so a code keeps one row.

The rows go in DayCloseDb, a D1 of their own (ADR 0001), not in BrokerTotalsDb: nothing can rebuild a Day close, so it must not share a database that is reset or rebuilt, and Production's is retained across a stack destroy, as Production's ArchiveDb is (ADR 0126). Days sealed before this shipped have none, and nothing backfills them.

IHSG's close is kept here too because the day index's row carries none: an index's frames carry no previous close, so the seal records no IHSG figures there. Its change is worked out against the trading day before's kept close.

Market Summary shows the newest day in `sealed_days`, which a seal writes in the same step as the index row.

Sites:

- `apps/dashboard/alchemy.run.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/server/day-close/db.ts`

Source: apinrdw/kumora#1045
