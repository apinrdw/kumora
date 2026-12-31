# Only a change gets a triangle; a balance keeps its sign

A signed figure was drawn five ways: a tabler arrow and a sign, ▲/▼ with no sign, a bare `+`/`−` in colour, `±` on zero, or "pts" for a change in a percentage. The owner chose one form for every page: a change, a figure's move from an earlier value of itself (a price from the previous close, IHSG, a stake or a holding's lots from the month or day before, an investor type's share, and Investor Tides' tide and each holder's value in it, which the owner ruled a change, not a balance), is written `▲ 1.23%` in the up colour or `▼ 1.23%` in the down colour, with no sign, a zero change is a muted `0.00%` with no triangle, and a change in a percentage is written in %, never pp or pts. A screen reader hears "up", "down" or "unchanged" in place of the triangle. It first heard "naik", "turun" or "tidak berubah"; the owner changed the words for spec #1236, since the dashboard is in English. Where a change in rupiah sits beside its % change, as on the Watchlist and the chart's headline, only the % carries the triangle and the rupiah keeps only its colour. Canvas labels and tooltip text write a change the same way; axis labels, bars and bubble rims stay colour only.

A balance, one side minus the other at one time (a broker's net, Delta and cumulative delta, Buy/Sell delta %, Imbalance, the landing page's Saldo), keeps its `+`/`−` sign and its colour, with no triangle, so ▲ always means "went up" and never "more buying". A zero balance has no sign and no up colour. ▲/▼ that mark a side, not a change (order flow events, a sweep's aggressor side), are untouched. Undoing it means a sign back on every change site, which all draw through `Delta` or `changeText`.

Sites:

- `apps/dashboard/src/lib/format.ts`
- `apps/dashboard/src/components/k/delta.tsx`
- `apps/dashboard/src/components/stocks/insider-tab.tsx`
- `apps/dashboard/src/components/stocks/net-buying.tsx`
- `apps/dashboard/src/components/investor-harbor/holder-moves.tsx`
- `apps/dashboard/src/components/investor-tides/investor-tides.tsx`
- `apps/dashboard/src/components/market-bubbles/bubble-labels.ts`
- `apps/dashboard/src/components/market-live/book-meters.tsx`
- `apps/dashboard/src/components/market-live/book-readout.tsx`
- `apps/dashboard/src/components/market-live/footprint-canvas.tsx`
- `apps/dashboard/src/components/market-ocean/breadth-list.tsx`
- `apps/dashboard/src/components/market-ocean/watchlist-books.tsx`
- `apps/dashboard/src/components/market-summary/net.tsx`

Source: none
