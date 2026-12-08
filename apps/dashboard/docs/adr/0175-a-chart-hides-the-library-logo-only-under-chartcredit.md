# A chart hides the library logo only under ChartCredit

Lightweight Charts draws a TradingView logo in the corner of its canvas, over the plot. Its licence lets a page hide the logo when the page itself names the library, links it to TradingView and keeps its copyright notice. So a chart sets `attributionLogo: false` only where `ChartCredit` (`components/k/chart-credit.tsx`), which carries that notice, is shown under it. Market Live's candle chart keeps its logo and has `ChartCredit` under it, which also covers the footprint that hides its logo in the same section; the Broker inventory chart hides its logo and the tab shows `ChartCredit` under it.

Rejected:

- Hiding the logo without the notice: the licence doesn't allow it.

Undoing it means turning the logo back on in each chart that hides it, after which `ChartCredit` is optional.

Sites:

- `apps/dashboard/src/components/k/chart-credit.tsx`
- `apps/dashboard/src/components/market-live/live-chart.tsx`
- `apps/dashboard/src/components/market-live/footprint-canvas.tsx`
- `apps/dashboard/src/components/stocks/broker-inventory-canvas.tsx`
- `apps/dashboard/src/components/stocks/broker-inventory.tsx`

Source: apinrdw/kumora#938
