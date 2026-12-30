# The bubble map is a canvas with ui-sdk nodes over it

A `<canvas>` gives a keyboard or a screen reader nothing to reach, and Investor Harbor answered that with one SVG of focusable nodes ([0144](0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)). Market Ocean Bubbles keeps its canvas: while the market trades its bubbles never rest, so every one of them would be a DOM write each frame ([0207](0207-the-bubble-map-comes-to-rest-when-nothing-changes.md) says when they do), and Investor Harbor's SVG averaged 25 ms a frame at 300 nodes and 92 ms at 1,000 while all of them moved ([apinrdw/kumora#777](https://github.com/apinrdw/kumora/issues/777)); SVG bubbles were not measured. Over the canvas lie invisible native links, one a bubble, and buttons, one a sector label, under one tab stop of ui-sdk's roving focus. The links are SVG: an HTML link's `aria-label` and place have the browser match its style again, 18 ms a recompute at 900 links under the app's styles, where a `<title>`'s text and a `<polyline>`'s points have not (0.5 ms). They are named and placed once a recompute, not each frame, so they trail the bubbles by up to a second; what must be exact (the arrows, the focus ring, the tooltip's anchor, a focus handed on) reads the physics instead. The pointer goes through them and the canvas keeps hit testing, so a click, a new tab and a drag are the map's own code. There is no pan or zoom, hence no `createViewport`, and nothing is shared with Investor Harbor. The owner turned SVG down on 29 Nov 2026. Undoing it means a drawing whose own elements take the focus and the pointer.

Sites:

- `apps/dashboard/src/components/market-bubbles/bubble-canvas.tsx`
- `apps/dashboard/src/components/market-bubbles/bubble-map.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-nodes.tsx`
- `apps/dashboard/src/components/market-bubbles/bubble-painter.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-pointer.ts`

Source: apinrdw/kumora#780, apinrdw/kumora#783
