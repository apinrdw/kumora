# The Broker inventory chart is drawn with Lightweight Charts

The Broker inventory chart was a hand-drawn SVG: the whole Range at one fixed scale, every element in the DOM, and nothing like the TradingView-based charts on Market Live. The owner decided it is drawn with Lightweight Charts 5.2.1, the library Market Live already loads, only in the browser (ADR 0025). Pane 0 holds the lines on a right net scale and the candles on the left price scale, so each line's tag sits by the plot's latest days, where the lines end; pane 1 holds the volume. Gap days stay on the time axis as whitespace, so a day's logical index is its axis index and a gap is a band. The gap bands, the selection band, the lines' dotted crossing of a gap, the marked day's crosshair and the lines' tags on the net axis are series primitives.

A drag on the plot stays a selection of days, as on the SVG chart: the library's pan on a pressed drag is off, and the chart's own pointer handlers read days off the time scale for hover, pin, drag and a candle's click. Zoom and pan in time come from the wheel, horizontal scrolling and the time axis instead (#941): the wheel and a pinch zoom, a horizontal wheel, a drag on the time axis and two fingers pan, and a vertical swipe still scrolls the page. The days in view stay inside the Range and out of the URL; a new Range, a new stock or a reload fits the whole Range, and anything else keeps the days in view. A drag on a price axis stretches it and a double click on any axis fits it, with no log or percent scale. The spec asks both to "drag any axis to stretch it" and that "dragging the time axis pans": the time axis pans, as the plot can't, and only the price axes stretch. The library's own time-axis drag stretches the days, so it is off and the chart's handlers pan instead. The canvas has no links, so the text copy beside it lists each candle's link to Market Live Waves.

The rail beside the chart, with its Day and Selection rows, folds into a legend on the plot (#942), so the figures sit by the lines they explain and the chart takes the rail's width. The legend is HTML laid over the canvas, right of the price axis and clear of the net axis; its rows let the pointer through to the chart but for each row's tag, which focuses that broker's Avg lines (#943), and its heading, with the dates and Clear, takes it.

The legend has since gone (#1069, spec #1065): nothing lies over the plot. The Broker summary docked beside it is the legend now, each plotted line pinned at its top in its colour with controls to hide or stop plotting it, and pointing at any of its rows focuses that broker, whose line stands out while the others dim. The legend's heading moved to the status line above the chart and the summary, which carries the dates, the selection and its Clear.

Rejected:

- Keeping the SVG and adding zoom by hand: the DOM grows with the Range and the brokers, and the chart would still differ from Market Live's.
- Drag pans, as the library does by default: members select days by dragging today, and the selection feeds the rail, the legend (now the status line) and the URL.
- A drag on the time axis stretching the days, as the library does and as the price axes do: with the plot's drag selecting days, the time axis is the only place a mouse without a horizontal wheel can pan.
- Lines as two series each, solid and dotted, for the gap crossings: twice the series, and their colours would have to stay in step.

Undoing it means a chart drawn in the DOM again, the primitives and the canvas's pointer handlers dropped, and the parity e2e cases that read the chart through its text copy kept as they are.

Sites:

- `apps/dashboard/src/components/stocks/broker-inventory-canvas.tsx`
- `apps/dashboard/src/components/stocks/broker-inventory-chart.tsx`
- `apps/dashboard/src/components/stocks/broker-inventory.tsx`
- `apps/dashboard/src/components/stocks/inventory-pointer.ts`

Source: apinrdw/kumora#938
