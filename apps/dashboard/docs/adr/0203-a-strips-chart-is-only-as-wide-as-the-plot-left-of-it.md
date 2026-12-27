# A strip's chart is only as wide as the plot left of it

The day profiles stand between the candles and the price axis (spec apinrdw/kumora#1210, the owner's choice). Lightweight Charts 5.2.1 has no place there: its price axis is part of the chart and its plot runs up to it. So the columns are a series primitive over the plot's right edge, with an opaque ground, and the library goes on treating the bars under it as visible and clickable.

Everything that reads the chart's width, its visible range or a pointer's place therefore counts the plot as ending at the strip's left edge (`chart-strip.ts`): the price and volume fits, centring on a picked event or sweep, the time axis' reset and drag, how far back a pan goes, following a new minute, and picking a minute or an object, by a click or a hover. Pointing at a price doesn't stop there: a row runs on across the columns, so `pointed-price.ts` reads its price on them too. New code on a chart with a strip takes the range through `leftOfStrip` and asks `covers` about a point that picks.

A zoom about a point under the strip, or past the plot, on the price axis, is about the strip's edge, one about a point left of it is about that point, and a pan is a pan, whichever gesture made it. So `chart-strip.ts` moves the point a wheel or a pinch gives the library to the strip's edge before the library reads it. Correcting the chart after the zoom instead lost part of a slanted wheel's sideways scroll at the day's end, where the library stops the chart between the two. A time axis drag gives no point, so that one zoom is corrected after.

The strip's width holds still while the main button or a finger holds the chart. The library pans from where the chart was as the drag began, so columns that came or went meanwhile threw the next step off by their room. A column toggled during a drag therefore comes or goes as the drag ends, and the drag goes on; ending the drag instead needs a second count of the library's own drag state, which went wrong with a right click in between.

Which part of the chart an event is on is `chart-part.ts`'s answer, from the element the event landed on, as the library tells it. No module measures it from the axes' sizes.

The room for the strip is a right offset in bars that `chart-strip.ts` moves by the strip's width in pixels, not the library's `rightOffsetPixels`. With that option on, every bar spacing change keeps the latest bar's pixels, so a time axis drag on a chart panned back zooms about a bar off the screen and the minutes in view fly away.

Rejected:

- The columns to the right of the price axis, which needs none of this: not what the owner picked.
- A second canvas beside the chart, with the price axis redrawn after it: the axis' drag, double click and labels would be rebuilt by hand.

Sites:

- `apps/dashboard/src/components/market-live/chart-strip.ts`
- `apps/dashboard/src/components/market-live/chart-canvas.tsx`
- `apps/dashboard/src/components/market-live/chart-pair.ts`
- `apps/dashboard/src/components/market-live/chart-part.ts`
- `apps/dashboard/src/components/market-live/chart-zoom.ts`
- `apps/dashboard/src/components/market-live/indicative-line.ts`
- `apps/dashboard/src/components/market-live/order-flow-marks.ts`
- `apps/dashboard/src/components/market-live/pointed-price.ts`
- `apps/dashboard/src/components/market-live/sweep-bubbles.ts`
- `apps/dashboard/src/components/market-live/volume-pane.ts`
- `apps/dashboard/src/lib/chart-nav.ts`

Source: apinrdw/kumora#1211
