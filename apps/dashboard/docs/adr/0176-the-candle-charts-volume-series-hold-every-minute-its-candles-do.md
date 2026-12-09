# The candle chart's volume series hold every minute its candles do

The candle chart draws a relay gap's minutes as whitespace on its candle series, and until Dec 2026 its three volume series held the candles' minutes only. Lightweight Charts 5.2.1 loses every bar's place in time that way. While the candle series alone holds rows (a code with no trade yet, on a day with a relay gap), a redraw of the same minutes leaves the data layer's sorted points pointing at replaced objects (`DataLayer.setSeriesData` clears its map, and `_replaceTimeScalePoints` keeps the old list when no time changed). The redraw after the volume series' first bar then deletes every point through those stale objects, and the time scale holds the volume's one minute as bar 0. The candle keeps its place on the canvas, but a mark placed by its time is drawn a whole day's bars to the left: `market-ocean-order-flow-events.spec.ts` failed on it whenever its trade and its event fell in one minute.

So `redraw` gives the volume pane the whitespace minutes too, and every series of the chart holds the same minutes, as the footprint chart's two series and the Broker inventory chart's already did.

Rejected:

- Redrawing only when the minutes changed: a redraw of the same minutes is how a new relay gap list or a snapshot arrives, and the library's stale list would still be one call away.

Undoing it means the library no longer keeps a stale list (check `_replaceTimeScalePoints` in the installed version), after which the volume series can hold the candles' minutes alone.

Sites:

- `apps/dashboard/src/components/market-live/chart-canvas.tsx`
- `apps/dashboard/src/components/market-live/volume-pane.ts`

Source: none
