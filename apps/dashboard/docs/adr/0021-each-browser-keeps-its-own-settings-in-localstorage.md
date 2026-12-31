# Each browser keeps its own settings in localStorage

Each browser keeps its own watchlist in localStorage, not on the account, and the other per-user settings follow it: the Speaker toggle (off until turned on), the All codes tab's standout level (1% until picked), Watchlist sweeps' Big only switch (off until turned on) and standout level (All until picked, apart from All codes'), the chart settings under one key, the fill estimate order size (one amount per unit, so the Rupiah / Lots toggle goes back to the last amount in each), the Order Book Sonar's value floor, filters and Rank by, the last stock, the book alerts' rules, chime and history, the Breadth lists' sort (each group's default until a column is picked), and the docked Broker summary's width (its default until dragged). The e2e seeds or reloads these keys (`apps/e2e/tests/market-ocean-watchlist.spec.ts`, `apps/e2e/tests/market-ocean-footprint-controls.spec.ts`).

Sites:

- `apps/dashboard/src/components/market-live/use-watchlist.ts`
- `apps/dashboard/src/components/market-live/speaker-toggle.tsx`
- `apps/dashboard/src/components/market-live/all-codes.tsx`
- `apps/dashboard/src/components/market-live/watchlist-sweeps.tsx`
- `apps/dashboard/src/components/market-live/use-chart-settings.ts`
- `apps/dashboard/src/components/market-live/use-order-size.ts`
- `apps/dashboard/src/components/order-book-radar/use-radar-settings.ts`
- `apps/dashboard/src/lib/last-stock.ts`
- `apps/dashboard/src/components/book-alerts/alert-store.ts`
- `apps/dashboard/src/components/shell/app-sidebar.tsx`
- `apps/dashboard/src/components/market-ocean/breadth-list.tsx`
- `apps/dashboard/src/components/stocks/broker-summary-dock.tsx`

Source: apinrdw/kumora#138, apinrdw/kumora#263, apinrdw/kumora#510, apinrdw/kumora#517, apinrdw/kumora#705, apinrdw/kumora#996, apinrdw/kumora#1027, apinrdw/kumora#1032, apinrdw/kumora#1072
