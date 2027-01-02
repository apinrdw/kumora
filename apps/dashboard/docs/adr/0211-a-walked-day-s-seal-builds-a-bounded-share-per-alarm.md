# A walked day's seal builds a bounded share per alarm

A History walk day's candles, footprints and sweeps are built from its tape at its seal. Each alarm now builds about 100,000 trades' minutes and, with work left, sets the seal for now, so the next alarm takes the next share. A share ends with the minute that brings it to the bound. Each minute lands with the build's progress, so a share that is cut off goes on from the last minute stored, and a share that lands is no failed try (ADR 0181).

The seal also ends its alarm: the day's broker totals are built in the next one. This holds for a day recorded live too, whose totals build then starts an alarm later.

Until January 2027 the build, the seal and the totals all ran in one alarm. Cloudflare stops a Durable Object event at 30 s of CPU. Six walked days sealed on 1 and 2 January used 22 to 32.5 s, and two of them were stopped (apinrdw/kumora#1499). The cost followed the candle rows, 126,000 to 159,000 a day, more than the trades: days of 0.8 and 3.8 million trades cost about the same. The totals alone took 10 to 14 s of it. A broker codes GET waiting behind the alarm was charged for its work, so that GET was what answered 500.

The bound still counts trades, as the sweep brokers build's does (ADR 0067): a minute has at most one candle and one footprint row a trade, so 100,000 trades bound the rows too, and the count is known once the minute is read. A day of 0.8 million trades takes about 9 alarms and one of 3.9 million about 40.

The object takes other calls between two shares, so a walk batch can bring a trade into a minute already built. The batch moves the build's progress back to before that minute, in the transaction that stores its trades, as a flushed trade moves the sweep brokers build back (ADR 0101). Only a trade the tape lacks moves it: Stockbit's cross-check walks a day again right after Ajaib's walk, about 1,000 stored trades every 3 s for an hour, and moving back for those would undo each share as it lands. The day checks again at each share that it can seal.

Sites:

- `apps/dashboard/src/server/market-live/order-flow-build.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#1499
