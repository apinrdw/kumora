# A sealed day records that it is unbuildable, for Market Summary to ask

Market Summary's Foreign flow and Top brokers read "Not available for this day" only for a gap day the reconcile has passed, and a sealed day unbuilt at 18:00 WIB may still build: a late walk can make it buildable. Only the trading-day object knows, and its buildable check scans every broker codes chunk of the day, too dear for a page load. So the reconcile poke and each build record an `unbuildable` fact (the instant) when they find the sealed day unbuildable, and drop it when a batch arms the day's build or a build lands. The object answers a GET of `/unbuildable` (`{"unbuildable": boolean}`) from that fact alone, and a day moved to R2 answers true, since it takes no more builds. Market Summary asks only while the day is unbuilt in BrokerTotalsDb and past the reconcile, once a read for both parts. An object that can't answer leaves the parts building, as an undecided day does, and the next read, five minutes on (ADR 0027), asks again.

Sites:

- `apps/dashboard/src/server/market-live/day-store.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/server/market-live/routes.ts`
- `apps/dashboard/src/server/market-live/day-calls.ts`
- `apps/dashboard/src/server/market-live/trading-day-object.ts`
- `apps/dashboard/src/server/market-summary/market-summary.ts`

Source: apinrdw/kumora#1045
