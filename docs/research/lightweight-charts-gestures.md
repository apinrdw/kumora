# What Lightweight Charts 5.2.1 does with a wheel, a mouse and fingers

For a ticket that lays something over a chart, answers its gestures or moves it from code. Seven of the eight agents of spec apinrdw/kumora#1210 worked these rules out again, and its reviews still found the gesture bugs one case at a time over three rounds.

Read on 2026-12-29 from the installed bundle; the line numbers are in its `dist/lightweight-charts.development.mjs`. The rules were measured that day in Chromium, on a chart of two panes with `handleScroll: { vertTouchDrag: false }`, as both Market Ocean charts have. When the library's version changes, measure them again from the repo's root. It takes under two minutes:

```sh
node --input-type=module < docs/research/lightweight-charts-gestures/check.mjs.txt
```

## How it hears a pointer

The wheel has one listener, on the whole chart (11075), so the axes and the corner under the price axis zoom too. Its place is held to the plot's width (7016): from the price axis or the corner the chart zooms about the plot's right edge.

A press or a finger goes to the part it lands on: a pane's plot, its price axis, the time axis, or the line between two panes, which takes 4 px of the parts on both sides (8684). The corner hears neither. `chartPartOf` in `apps/dashboard/src/components/market-live/chart-part.ts` tells the part. Each part has a handler of its own (7992), and it goes by three rules:

- **It follows one pointer,** the mouse's main button or the first finger to land on the part, until that is released or lifts. It hears the moves on the page's root (8339, 8374), so a drag goes on off the chart and out of the window. It hears the button by `mousedown` and `mouseup`. Hear a drag by those too: while another button is held, the main one makes no `pointerdown` or `pointerup`.
- **A drag starts at 5 px,** across and down together. Under that the press is a click, or a tap if the finger lifts within 240 ms. Chromium tells a page nothing of a lone finger's first 15 px, so a real finger starts one later.
- **A finger's drag that is at least half as steep as it is wide is the page's,** and the chart takes none of it. That is settled at those 5 px, once, on a plot and on the time axis. On a price axis every finger's drag is the page's, and on the line between two panes only a flatter one is.

## What each gesture does

- **Wheel:** `deltaY` zooms about its place, by a tenth of the bar spacing at most, then `deltaX` pans 0.8 px for each of its own.
- **Drag on a plot:** pans, counted from the drag's second step, so the first two steps move nothing. After a drag of one step there, the next is counted from its first. It moves the prices too once their axis has been stretched. After a finger's the chart coasts on, for 2 s at most at 6 px a bar. A press or a finger on a plot, or a call that moves the chart, ends that. A wheel or a press on an axis doesn't, but the coast's next frame undoes a wheel's shift.
- **Drag on the time axis:** changes the bar spacing about the plot's right edge, counted from the press.
- **Drag on a price axis,** a mouse's only: stretches the prices, counted from the press. On pane 0 of both Market Ocean charts `chart-zoom.ts` puts the automatic scale back after one, the stretch kept in it, so a later pan only goes sideways.
- **Drag on the line between two panes:** moves it, and pans nothing.
- **Double click or tap:** its second release comes within 500 ms of the first press and under 5 px from it, 30 px for a finger. On the time axis it puts the default bar spacing and right offset back, which both Market Ocean charts turn off for a reset of their own (`chart-zoom.ts`). On a price axis it puts the automatic scale back. On a plot `subscribeClick` hears its first press and `subscribeDblClick` its second. A second one further off in that time is heard by neither.
- **Long press:** a finger that stays on a plot for 240 ms shows the crosshair, and drags then move that in any direction, not the chart. The lift doesn't end it. The next tap on the same plot does, and is a click as any tap is. So does a mouse over that plot.

## A pinch

Each plot makes its own (8440 to 8466), by a count of all the fingers on the page. It counts them when one of its own fingers, those that landed on it, lands or lifts, and at no other time:

- **Two start a pinch,** wherever the other is: on either plot, on an axis, in the corner or off the chart. Any other number ends it, and the finger the plot follows then pans on.
- **They don't after a move** of the finger the plot follows, outside a pinch, until the count is one. So a finger added to a drag makes no pinch, and after a lone finger's drag a pinch whose first finger is elsewhere pans the plot.
- **They don't after its long press** either, until the lift of the finger the plot follows leaves none on the page.
- **It zooms** as the plot's own fingers move, while two are on the page: about the middle of the two as it started, held to the plot's width. After a lift elsewhere they move nothing until another finger lands.
- **With one finger on each plot,** the first is a lone one on its own: it pans, and its rest is a long press.
- **It is a click too,** at the lift of the finger the plot follows, which is the first of two on one plot. Only a drag after the pinch takes that away. `chart-click.ts` leaves out the click of a pinch with both fingers on the chart.

## What interrupts one

- **Another button** where the drag is: nothing.
- **A press off an axis** in that axis' drag ends it for good: any button's or any finger's, on your own control too (8395 to 8414). A pan goes on, and so does a drag of the line.
- **A wheel or a call in a pan:** the new bar spacing stays, and the drag's next step puts the right edge back where the drag has it. A sideways wheel makes the chart jump by the px from the plot's left to the pointer, and the drag moves nothing more.
- **A wheel or a call in a time axis drag:** the drag's next step undoes its zoom, but not its shift. A sideways wheel does nothing.
- **A second finger in a finger's pan:** nothing on that plot, on the price axis, in the corner or off the chart. On the other plot it pinches. On the time axis it ends the pan for good, and on the plot's own price axis, once stretched, its lift does.
- **The page scrolling by itself under a finger's drag:** it counts as the finger's own way up or down, since the chart reads `pageX` and `pageY` (8579). Whatever grows above the chart does it: Chromium scrolls the page by as much, so that what shows stays in place. Half of the finger's way across is enough, and the chart then leaves the drag to the page. Once the direction is settled it does nothing. Market Ocean's header grew by 22 px as its figures came in, and so keeps one height now (apinrdw/kumora#1391).
- **`touchcancel`** ends only the long press' wait (8392), so a cancelled drag is still on ([reported upstream](https://github.com/tradingview/lightweight-charts/issues/2262)). The next touch takes it up if it has the same `identifier`, as Chromium's has, and the chart jumps by how far apart the two are. One with another identifier only ends it.
- **A mouse release the page never hears** leaves the pan following the pointer until the next one.

The sideways wheel in a pan, the stretched price axis that ends one, the pinch that pans, `touchcancel` and the lost release are the library's own faults, and no chart here works around them. Only the stretched axis can't end a pan on pane 0 of either Market Ocean chart (**Drag on a price axis** above).

## Moving and reading a chart from code

- **A call is taken up in the next paint.** After `scrollToPosition`, `setVisibleLogicalRange`, a time scale's `applyOptions` or a double click on the time axis, the chart answers with its old place until then, and reports the new range there.
- **A gesture reports its range within its own event,** and a zoom reports two: the new spacing about the right edge, then about its point. With no automatic price axis and no crosshair showing, it reports one, in the next paint.
- **In `subscribeSizeChange`** `timeScale().width()` is the new width already, but coordinates and ranges are the old plot's until the paint.
- **The visible range is the whole plot's,** the bars under what you draw over it included.
- **A new bar scrolls the chart on** while the last bar is in the plot (7117 to 7143). In a blank bar's place, such as a relay gap's, it does so only with `allowShiftVisibleRangeOnWhitespaceReplacement`, which both Market Ocean charts turn on. A chart that fell behind stays behind: its last bar is out of the plot.
- **`subscribeCrosshairMove` tells three things.** A pointer moved on a plot: the event has a `point` and a `sourceEvent`. The pointer left: neither. The chart moved under a resting pointer, or under a crosshair set from code: a `point` and no `sourceEvent`.
- **A mouse's drag that ends off its plot** reports nothing as the button comes up, or after. The crosshair stays at the plot's edge, as if the pointer rested there.
- **Hear a hover through `chart-hover.ts`,** which tells a chart's own pointer from the crosshair the other chart's pointer sets on it, and that it left after such a drag.
- **`setCrosshairPosition` and `clearCrosshairPosition` report nothing** as they are called. The chart's next move reports a crosshair that was set, but never that one was cleared, so what was drawn from the last event stays.
- **The crosshair's label names the pointer's price in `Normal` mode only.** `Magnet`, the default, names the nearest close of the series on the pane's price axes, `MagnetOHLC` the nearest of their four prices, and `Hidden` has no label. `day-profiles.ts` switches to `Normal` while the columns show.
- **`rightOffsetPixels` holds the last bar's distance from the right edge in px,** so a time axis drag of a chart panned back slides it. A right offset in bars doesn't.

## Drawing over a chart

The top canvas holds the crosshair, then the `top` views, then the titles of the series and of their price lines, which nothing attached can cover (9902 to 9911, 3718).

- **Among the `top` views** the order is the series', the one under the pointer last. The order of attaching counts only within one series. Every `drawBackground` comes before any `draw`.
- **A pane's own primitive never reaches the top canvas.** Whatever its `zOrder` says, it is drawn on the main one, under every series (3209, 9530).
- **On an axis** a `top` view covers the crosshair's label. A `normal` one lies over the axis' own times or prices, and under that label and a series' last price (9228 to 9241, 10481 to 10503).
- **A pointer's move paints the top canvas,** and the main one too when what it points at changes: a series, or what a primitive's `hitTest` names (6806).

## The cases to cover

- **Place:** beside what you draw, on it, the price axis, the time axis with its first and last row of pixels, the corner, the line between two panes.
- **Gesture:** a wheel, a slanted and a sideways one, a pinch by where each finger lands, a mouse's and a finger's drag, a double click, a long press.
- **Interruption:** none, your own control used meanwhile, another button, a second finger, a wheel, the pointer out of the window, a `touchcancel`, a release the page never hears.

"wherever on the candle chart a gesture is made…" in `apps/e2e/tests/market-ocean-day-profiles.spec.ts` is the test to copy: it draws all three from a seed and holds each gesture to one plain rule. It leaves out the line between the panes, the long press, a wheel in a drag, `touchcancel` and the lost release.
