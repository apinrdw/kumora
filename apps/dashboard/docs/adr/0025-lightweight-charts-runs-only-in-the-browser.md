# Lightweight Charts runs only in the browser

Lightweight Charts runs only in the browser, in its own chunk: the Worker's server render never imports it, and other pages never load it. Market Live's candle chart and footprint chart and the Stock page's Broker inventory chart load it this way.

Sites:

- `apps/dashboard/src/components/market-live/live-chart.tsx`
- `apps/dashboard/src/components/market-live/footprint-chart.tsx`
- `apps/dashboard/src/components/stocks/broker-inventory-chart.tsx`

Source: apinrdw/kumora#138
