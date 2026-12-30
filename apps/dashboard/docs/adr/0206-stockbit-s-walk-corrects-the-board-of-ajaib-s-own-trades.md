# Stockbit's walk corrects the board of Ajaib's own trades

Ajaib names no board, so a trade it alone supplied counts as regular unless no regular order could have made it (ADR 0204). A negotiated trade that counts as regular moves its candle, footprint, sweeps, net flow, VWAP and broker totals. Stockbit's walk after the close names each trade's board. So a sealed relay day takes from it the board of each trade only Ajaib supplied, and the side that board decides: none on the negotiated board. Price, lots and time stay Ajaib's, and where Stockbit's differ they are only logged. A trade Stockbit supplied is never changed, nor is one by Ajaib's own walk.

Each minute's corrected trades, their codes' candles and footprints, and the minute's sweep brokers land in one transaction, with facts saying the broker totals and the Day close are stale. A batch sent again finds the boards right and corrects nothing, so those facts must not wait for a later write. Broker totals and the Day close are built again 5 minutes after the last correction, and the day's move to R2 waits for both. A day whose move started takes no correction. A walk can also start before 17:00, and never sends a trade twice, so the boards it names before the seal are kept and applied right after it.

A sealed day's tape, candles and sweeps answers therefore can't be kept for a year from 17:00. The browser keeps them a minute while the day takes broker codes, then for good. A version number in their URLs would have needed the page to learn it first, from a day strip it keeps until the next seal.

Order flow events stay as they were judged live, and so do the figures a later day already read from this one, like its volume baselines.

Sites:

- `apps/dashboard/src/server/market-live/board-corrections.ts`
- `apps/dashboard/src/server/market-live/recorded-answers.ts`
- `apps/dashboard/src/server/market-live/tape-chunks.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#1223
