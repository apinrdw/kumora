# ui-sdk's Canvas behaviours draw the Holder map as one SVG

TanStack Charts' Canvas renderer paints only the final state, so no change of the Holder map could be animated. The map is now one SVG in the frame of ui-sdk's `createViewport`, its nodes focusable and under one tab stop, sharing one tooltip. React renders what a frame never changes, and the painter writes the rest, so neither undoes the other; every ease runs in one frame loop, so any can be interrupted at the value shown. The old picture stays up until the next is laid out, and then morphs into it. A frame writes what a browser needn't match style rules for, which is what it costs under the app's styles, and a new layout's glide, the Off list's fade and the emphasis each have a limit of nodes, over which they jump; the viewport's eases have none, but a glide that jumps takes its fit along. The owner set those limits, and turned down TanStack's own SVG `motion` renderer and a shadow root, on 29 Nov 2026, accepting that `createViewport` is `@experimental` in a beta and that a wheel zoom is slower than the chart's; the benchmark is on [apinrdw/kumora#777](https://github.com/apinrdw/kumora/issues/777). No map code imports TanStack's `forceLayout`, which the band rings replaced (ADR 0145); Holding composition is still its chart, so the dependency stays. The cost is DOM: up to five elements a node and one a link, which Canvas had none of. Undoing it means a drawing with its own hit testing, keyboard, tooltip and animation.

Sites:

- `apps/dashboard/src/components/holder-map/frame-loop.ts`
- `apps/dashboard/src/components/holder-map/holder-map-graph.tsx`
- `apps/dashboard/src/components/holder-map/map-canvas.ts`
- `apps/dashboard/src/components/holder-map/map-drawing.tsx`
- `apps/dashboard/src/components/holder-map/map-emphasis.ts`
- `apps/dashboard/src/components/holder-map/map-gesture.ts`
- `apps/dashboard/src/components/holder-map/map-leavers.ts`
- `apps/dashboard/src/components/holder-map/map-morph.ts`
- `apps/dashboard/src/components/holder-map/map-paint.ts`
- `apps/dashboard/src/components/holder-map/use-map-canvas.ts`

Source: apinrdw/kumora#770, apinrdw/kumora#772, apinrdw/kumora#773, apinrdw/kumora#774, apinrdw/kumora#775, apinrdw/kumora#776, apinrdw/kumora#777, apinrdw/kumora#791
