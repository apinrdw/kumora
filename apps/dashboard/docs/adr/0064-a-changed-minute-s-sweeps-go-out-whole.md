# A changed minute's sweeps go out whole

When a minute's sweeps change, every delta sends that minute's sweeps whole, and the page replaces its copy. The candle book is then the only place sweeps are grouped, so the page's join can't leave a gap or count a sweep twice. A peak minute of 370 sweeps measured 21.7 KB in its last delta and 11.0 KB a delta over its 240 deltas (`sweeps.test.ts`).

They go out for the codes some viewer selected or watches (spec apinrdw/kumora#996). Watchlist sweeps lists every watchlist code's sweeps live, and its store replaces a minute's copy as the selected code's sweep store does. The trading-day object hands `takeChanged` both sets from its on-demand set: footprints go out for the selected codes alone, sweeps for the selected and the watched.

A delta is one text for every viewer, so its sweeps grow with the codes watched across all viewers, not one viewer's. Each watched code whose minute regrouped in the last ~250 ms adds that minute's sweeps as an entry of its own, about 59 bytes a sweep by the figure above. Ten watched codes at that peak in the same minute would add about 217 KB to one delta. That is the one-code figure multiplied: a delta with many watched codes wasn't measured.

If that proves too heavy, the fallback is to send a minute's sweeps at most once a second.

Sites:

- `apps/dashboard/src/server/market-live/candles.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/components/market-live/watchlist-sweeps-store.ts`

Source: apinrdw/kumora#279
