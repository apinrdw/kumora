# ui-sdk's Canvas behaviours draw the Holder map as one SVG

The Holder map was drawn with TanStack Charts: links and dots on its Canvas renderer, labels in SVG. That renderer paints only the final state, so a refocus, a trading-day change, a fit and the Off list toggle all jumped, and a chart can't be animated between two of its definitions. The map is now one SVG in the frame of ui-sdk's `createViewport` (apinrdw/kumora#770): links are lines, nodes are focusable `<g>`s with one roving tab stop (`createRovingFocus`, `spatialMove`), and every node shares one ui-sdk Tooltip. No map component imports TanStack's `Chart` or its marks. Its `forceLayout` still lays the map out in the worker, and Holding composition is still a TanStack chart, so the dependency stays. TanStack's own SVG `motion` renderer was the alternative; the owner turned it down for ui-sdk on 29 Nov 2026, and accepted that `createViewport` is marked `@experimental` in a beta.

React renders what a frame never changes: the elements, their colours, names and texts. Everything a zoom, a tween or the active node moves is written to the SVG by `paintNodes`, `paintLinks` and `paintRing` (`map-paint.ts`) from a frame of the zoom and each node's place, and React renders none of those attributes, so a frame costs no render and a render never undoes a frame. A pan writes the transforms of the two layers, the world, which zooms, and the texts, which don't.

A frame writes what a browser needn't style by, where it can. Under the app's styles, Blink matches about 350 selectors anew for every element whose `transform`, `r`, `d` or CSS variable changes, as an attribute or inline, and for all under an element whose variable changes: 19 ms a frame for 1,000 nodes' transforms. So a dot sits in an SVG of its own, whose `viewBox` scales it back from the world's zoom (an Off list dot's `r` is written, as its dashes go by its circle's own length), a link is a `<line>`, not a path, whose stroke doesn't scale, and a text is placed by `x` and `y`, so all keep their sizes in px. The world doesn't carry the viewport's `--canvas-zoom`, and an attribute that stays is not written again. It is measured by `vp run bench:holder-map`, on apinrdw/kumora#777.

Every ease runs in one frame loop (`makeFrameLoop`, `frame-loop.ts`), not in CSS transitions: the drawing is written in px from the zoom and each place, so a frame needs the value in between, and an interruption needs the value shown. Each thing that eases is a tween of it, and the loop paints once after all have stepped. The viewport is two of `createViewport`: `viewport` is the one shown, which a wheel, drag or pinch moves at once, and `goal` is where it is easing to, which every other change is told, so a zoom during an ease adds up.

A new layout, a refocus's or a trading day's, morphs, and so does the Off list toggle, which keeps its layout and so only fades: `morphOf` (`map-morph.ts`) matches nodes by id and links by their two ends, glides what is in both scenes, and fades the rest. What it fades is its own factor of a part's opacity, `presence`, apart from its look's. The old picture stays up, taking no click or Enter, until the worker answers, and the scene React renders is then the new one only: what leaves is a copy of its elements (`map-leavers.ts`), which has no focus, name or pointer, so a fade needs no render to end.

Each kind of ease has its own limit (`MOST_EASED`, `frame-loop.ts`), and over it the change jumps. The count is the nodes drawn, in the old picture or the new: an Off list that is hidden doesn't count. A new layout eases up to 300 nodes, the Off list toggle up to 1,000, and the emphasis up to 700. A new layout that jumps has its fit jump with it; a refit that changes no layout, as the toggle's, eases at any size. The owner set the limits on 29 Nov 2026 in place of one of 1,000, which came from a synthetic SVG bench that put a morph of 1,000 nodes at 17 ms a frame. The real component, on a production build and synthetic hubs (apinrdw/kumora#777), takes 92 ms on average, and one frame in all with the CPU 4x slower. The rule is about 30 frames a second, and 3 frames an ease at 4x:

| Ease                                          | Limit | Mean ms a frame there | At 4x slower  | At 1,000 nodes          |
| --------------------------------------------- | ----- | --------------------- | ------------- | ----------------------- |
| New layout                                    | 300   | 25                    | 119, 3 frames | 92; 527 at 4x, 1 frame  |
| Off list toggle                               | 1,000 | 20                    | 119, 3 frames | the limit               |
| Emphasis, the pointer on to the map or off it | 700   | 34                    | 111, 3 frames | 46; 123 at 4x, 2 frames |

Wheel zoom has no limit, and costs more than the chart's did: a mean of 22.8 ms a frame against TanStack's 19.2 at 1,000 nodes (both 16.7 at the median), 60 against 53 at 3,000, and at 4x 27.5 against 25.6 at 200, 96 against 74 at 1,000 and 198 against 181 at 3,000. At 200 nodes it is level, at 16.7. The owner accepted that, and turned a shadow root down, which would have cut the refocus of 1,000 nodes from 92 ms to 50 and left zoom, bound by the layout of text, as it is. A pan is no slower than the chart's: 18.4 ms against 45 at 3,000 nodes.

The emphasis of the hovered, focused or searched node is a factor of its own (`map-emphasis.ts`): a frame multiplies a label's and a link's opacity by it, and mixes a lowered dot's colour into the map's through a CSS variable on its group. A lowered dot isn't faded, as the links under it would show through its code, so its group's opacity is `presence` alone.

The mouse picks as the chart did, the topmost dot under it, else the nearest edge within 48 px, so a dot of a few px on a zoomed-out hub can still be pointed at. The map is a group, no longer an image, under the same summary: an image's parts are hidden from a screen reader, and here each node is a button named by its tooltip's text.

The cost is DOM: up to four elements a node and one a link, which Canvas had none of. Undoing this means a drawing with its own hit testing, keyboard, tooltip and animation.

Sites:

- `apps/dashboard/src/components/holder-map/frame-loop.ts`
- `apps/dashboard/src/components/holder-map/map-canvas.ts`
- `apps/dashboard/src/components/holder-map/map-drawing.tsx`
- `apps/dashboard/src/components/holder-map/map-emphasis.ts`
- `apps/dashboard/src/components/holder-map/map-leavers.ts`
- `apps/dashboard/src/components/holder-map/map-morph.ts`
- `apps/dashboard/src/components/holder-map/map-paint.ts`

Source: apinrdw/kumora#770, apinrdw/kumora#772, apinrdw/kumora#773, apinrdw/kumora#774, apinrdw/kumora#775, apinrdw/kumora#776, apinrdw/kumora#777
