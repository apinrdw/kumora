# A sealed day records that it is unbuildable, for Market Summary to ask

Market Summary's Foreign flow and Top brokers read "Not available for this day" only for a gap day the reconcile has passed, and a sealed day unbuilt at 18:00 WIB may still build: a late walk can make it buildable. Only the trading-day object knows, and its buildable check scans every broker codes chunk of the day, too dear for a page load. So the reconcile poke and each build record an `unbuildable` fact (the instant) when they find the sealed day unbuildable, and a build that lands drops it. The object answers a GET of `/unbuildable` (`{"unbuildable": boolean}`) true only while it holds the fact and no build is armed, read from the fact and the build wake's deadline. Nothing clears the fact when a build is armed, so nothing that arms one (a batch, the reconcile poke, the seal, a failed build's next try) can leave the day reading unbuildable: it is undecided until that build lands or finds it unbuildable again. A day found unbuildable arms no build when its object starts, though its broker totals fact still reads due or stale: a start brings no trade, and that build would make every ask that woke the object read undecided. A batch or the reconcile poke arms it. A day moved to R2 answers true, since it takes no more builds. Market Summary asks only while the day is unbuilt in BrokerTotalsDb and past the reconcile, once a read for both parts. An object that can't answer leaves the parts building, as an undecided day does, and the next read, five minutes on (ADR 0027), asks again.

Sites:

- `apps/dashboard/src/server/market-live/day-store.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/server/market-live/routes.ts`
- `apps/dashboard/src/server/market-live/day-calls.ts`
- `apps/dashboard/src/server/market-live/trading-day-object.ts`
- `apps/dashboard/src/server/market-summary/market-summary.ts`

Source: apinrdw/kumora#1045
