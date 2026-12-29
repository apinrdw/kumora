# What Lightweight Charts 5.2.1 does with a wheel, a mouse and fingers

For a ticket that lays something over a chart, answers its gestures or moves it from code. Seven of the eight agents of spec apinrdw/kumora#1210 worked these rules out again, and its reviews still found the gesture bugs one case at a time over three rounds.

Read on 2026-12-29 from the installed bundle; the line numbers are in its `dist/lightweight-charts.development.mjs`. A figure was measured that day on a plain chart with `handleScroll: { vertTouchDrag: false }`, as both Market Ocean charts have it. Check both again when the library's version changes.

## Which part hears it

- **The wheel** has one listener, on the whole chart (11075), so the axes and the corner under the price axis zoom too. Its place is held to the plot's width (7016): from the price axis or the corner the chart zooms about the plot's right edge.
- **A press or a finger** goes to the part whose canvas it lands on, to the pixel: a pane's plot, its price axis, the time axis, or the line between two panes (7992). The corner hears neither. `chartPartOf` in `apps/dashboard/src/components/market-live/chart-part.ts` tells the part.
- **The rest of a drag** is heard on the page's root (8339, 8374), wherever the pointer goes.

## What each gesture does

| Gesture                 | Starts                                                                                                                       | Does                                                                                                                                    | Ends                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Wheel                   | At once                                                                                                                      | `deltaY` zooms about its place, by a tenth of the bar spacing at most, then `deltaX` pans 0.8 px for each of its own                    | At once                                                                                      |
| Mouse drag on a plot    | The main button, moved 5 px across and down together                                                                         | Pans, counted from the drag's second step, so its first two steps move nothing                                                          | The main button's release                                                                    |
| Finger's drag on a plot | The same 5 px. One at least half as steep as it is wide there is the page's, and the chart takes none of it                  | Pans as the mouse does, then coasts, for 2 s at most at 6 px a bar. A press on a plot, a pinch or a call that moves the chart ends that | That finger's lift                                                                           |
| Drag on the time axis   | The press                                                                                                                    | Changes the bar spacing about the plot's right edge, and holds off any pan meanwhile                                                    | The release                                                                                  |
| Drag on a price axis    | The press                                                                                                                    | Stretches the prices. A finger's does nothing with `vertTouchDrag: false`                                                               | The release                                                                                  |
| Pinch                   | The second finger lands on a plot, wherever the first one is. One that lands on the time axis starts that axis' drag instead | Zooms about the middle of the two fingers as they landed                                                                                | Either finger's lift, which `subscribeClick` hears as a tap (`chart-click.ts` leaves it out) |
| Long press              | A finger that stays 240 ms                                                                                                   | Shows the crosshair, and a drag then moves that and not the chart                                                                       | The next tap, which is a click too. The lift ends nothing                                    |

## What interrupts one

- **Another button,** pressed or released in a mouse drag: nothing.
- **A wheel in a pan:** the new bar spacing stays, and the drag's next step puts the right edge back where the drag has it. A sideways wheel makes the chart jump by the pointer's distance from the plot's left (470 px here), and the drag moves nothing more.
- **A second finger in a pan:** nothing, on a plot. That plot then makes no pinch either until a lone finger lands on it, so a pinch whose first finger is on an axis pans it instead.
- **`touchcancel`** ends only the long press' wait (8392). The next touch goes on with the cancelled drag, so the chart jumps by how far apart the two are (220 px here).
- **A mouse release the page never hears** leaves the pan following the pointer until the next one.

The last four are the library's own, and no chart here works around them.

## Moving and reading a chart from code

- **A call is taken up in the next paint.** After `scrollToPosition`, `setVisibleLogicalRange` or a time scale's `applyOptions`, the chart answers with its old place until then, and reports the new range there.
- **A gesture reports its range within its own event,** and a zoom reports two: the new spacing about the right edge, then about its point.
- **In `subscribeSizeChange`** `timeScale().width()` is the new width already, but coordinates and ranges are the old plot's until the paint.
- **The visible range is the whole plot's,** the bars under what you draw over it included.
- **`setCrosshairPosition` and `clearCrosshairPosition` report nothing** as they are called. The chart's next move reports a crosshair that was set, as an event with no `sourceEvent`; a cleared one is never reported, so what was drawn from the event stays. Only an event with a `sourceEvent` is a pointer's.
- **The crosshair sticks to the bar's close** unless its `mode` is Normal, so its label names another price than the pointer's.
- **`rightOffsetPixels` holds the last bar's distance from the right edge in px,** so a time axis drag of a chart panned back slides it (20 bars here, from 6 to 7.5 px a bar). A right offset in bars doesn't.

## Drawing over a chart

The top canvas holds the crosshair, then the `top` views in the order they were attached, then the price lines' titles, which nothing attached can cover (9902 to 9911). A pointer's move paints that canvas alone.

## The cases to cover

- **Place:** beside what you draw, on it, the price axis, the time axis with its first and last row of pixels, the corner.
- **Gesture:** a wheel, a slanted and a sideways one, a pinch by where each finger lands, a mouse's and a finger's drag, a double click, a long press.
- **Interruption:** none, your own control used meanwhile, another button, a second finger, a wheel.

"Wherever on the candle chart a gesture is made…" in `apps/e2e/tests/market-ocean-day-profiles.spec.ts` is the test to copy: it draws all three from a seed, but for the long press and the wheel in a drag, and holds each to one plain rule.
