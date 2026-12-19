# ui-sdk's Canvas behaviours draw Investor Harbor as one SVG

TanStack Charts' Canvas renderer paints only the final state, so no change of Investor Harbor could be animated. The map is now one SVG in the frame of ui-sdk's `createViewport`, its nodes focusable and under one tab stop, sharing one tooltip. React renders what a frame never changes, and the painter writes the rest, so neither undoes the other; every ease runs in one frame loop, so any can be interrupted at the value shown. The old picture stays up until the next is laid out, and then morphs into it, what arrives growing out of the node it hangs on; the first picture grows out of its focus. A node can be dragged: `createViewport` drags only the frame, so a press past the click slop on a node is ours, its places an overlay on the layout's, which never changes, and a morph starts from both as shown. The dragged node's fan and neighbours move on springs of the same loop, solved exactly so that a frame's length changes nothing, and at rest they ask for no frame. What the chip bar's filters hide of a fan moves with it, to be there once shown. Fit and a refocus put the nodes back; over the glide's limit, and under reduced motion, the fan moves at once and the neighbours stay. A frame writes what a browser needn't match style rules for, which is what it costs under the app's styles: a node's place, size and a name's growth with the zoom go in a `viewBox` or an attribute, never a CSS property or variable, and a new layout's glide, the filters' fade and the emphasis each have a limit of nodes, over which they jump (the fade and the emphasis now share a number but not a cost, so they stay two); the viewport's eases have none, but a glide that jumps takes its fit along. The owner set those limits, and turned down TanStack's own SVG `motion` renderer and a shadow root, on 29 Nov 2026, accepting that `createViewport` is `@experimental` in a beta and that a wheel zoom is slower than the chart's; the benchmark is on [apinrdw/kumora#777](https://github.com/apinrdw/kumora/issues/777). The same day, once the rings and a legend filter (now the chip bar's) were timed (apinrdw/kumora#798), the owner lowered the fade's from 1,000 and kept the others. No map code imports TanStack's `forceLayout`, which the band rings replaced (ADR 0148); Holding composition is still its chart, so the dependency stays. The cost is DOM: up to five elements a node and one a link, which Canvas had none of. A name's lines would be four more a node, so the painter draws them too, in a group React renders empty, and only as the name first shows: 24 of 3,000 nodes are named at rest, and with every name rendered a filter of them took 103 ms a frame against 65 (apinrdw/kumora#1077). Undoing it means a drawing with its own hit testing, keyboard, tooltip and animation.

Sites:

- `apps/dashboard/src/components/investor-harbor/frame-loop.ts`
- `apps/dashboard/src/components/investor-harbor/investor-harbor-graph.tsx`
- `apps/dashboard/src/components/investor-harbor/map-canvas.ts`
- `apps/dashboard/src/components/investor-harbor/map-drag.ts`
- `apps/dashboard/src/components/investor-harbor/map-drawing.tsx`
- `apps/dashboard/src/components/investor-harbor/map-emphasis.ts`
- `apps/dashboard/src/components/investor-harbor/map-fit.ts`
- `apps/dashboard/src/components/investor-harbor/map-gesture.ts`
- `apps/dashboard/src/components/investor-harbor/map-leavers.ts`
- `apps/dashboard/src/components/investor-harbor/map-morph.ts`
- `apps/dashboard/src/components/investor-harbor/map-paint.ts`
- `apps/dashboard/src/components/investor-harbor/use-map-canvas.ts`

Source: apinrdw/kumora#770, apinrdw/kumora#772, apinrdw/kumora#773, apinrdw/kumora#774, apinrdw/kumora#775, apinrdw/kumora#776, apinrdw/kumora#777, apinrdw/kumora#791, apinrdw/kumora#794, apinrdw/kumora#797, apinrdw/kumora#798
