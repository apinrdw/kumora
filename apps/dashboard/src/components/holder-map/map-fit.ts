// The viewport that fits the Holder map in its frame, clear of what lies over
// it: the search and the view's buttons along the top, and the legend in the
// bottom left corner.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import type { CanvasRect, Viewport } from "@ui-sdk/core"
import { Effect } from "effect"

import type { Place } from "./map-paint"
import { dotRadius, type SceneNode } from "./map-scene"

// A zoom's limits, in px per layout unit.
export const MIN_ZOOM = 0.001
export const MAX_ZOOM = 100
// How many parts of the corner a fit tries to leave, beside it or above it.
const PARTS = 8
// The least part of its scale a fit gives up to clear the corner: below it, as
// with the legend open on a phone, it goes under the corner.
const LEAST_PART = 0.5
// Between a dot and the corner, in px.
const CORNER_GAP = 4

export type Size = { readonly width: number; readonly height: number }

// What lies over the frame, in px: so much of its top, and a box in its bottom
// left corner.
export interface Over {
  readonly top: number
  readonly corner: Size
}

type Dot = Pick<SceneNode, "id" | "x" | "y" | "radius" | "minRadius">

// The viewport that shows all of `extent` in the frame's part right of `left`,
// below `top` and above `bottom`.
const within = (
  extent: CanvasRect,
  size: Size,
  { left, top, bottom }: { left: number; top: number; bottom: number }
) =>
  Effect.sync((): Viewport => {
    const width = Math.max(1, size.width - left)
    const height = Math.max(1, size.height - top - bottom)
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min(
          width / Math.max(extent.right - extent.left, 1),
          height / Math.max(extent.bottom - extent.top, 1)
        )
      )
    )
    return {
      x: left + width / 2 - ((extent.left + extent.right) / 2) * zoom,
      y: top + height / 2 - ((extent.top + extent.bottom) / 2) * zoom,
      zoom,
    }
  })

// Whether no dot is under the corner.
const clears = (
  { x, y, zoom }: Viewport,
  size: Size,
  corner: Size,
  dots: ReadonlyArray<Dot>,
  moved: ReadonlyMap<string, Place>
) =>
  Effect.succeed(
    dots.every((dot) => {
      const at = moved.get(dot.id) ?? dot
      const reach = dotRadius(dot, zoom) + CORNER_GAP
      return (
        x + at.x * zoom - reach >= corner.width ||
        y + at.y * zoom + reach <= size.height - corner.height
      )
    })
  )

// The room a fit tries to leave the corner, beside it or above it.
const roomsFor = ({ width, height }: Size) =>
  Effect.succeed(
    Array.from({ length: PARTS }, (_, at) => (at + 1) / PARTS).flatMap(
      (part) => [
        { left: width * part, bottom: 0 },
        { left: 0, bottom: height * part },
      ]
    )
  )

// The largest viewport that shows all of `extent`, with no dot under the corner
// unless that takes too much: as far aside or above as it takes, of the two the
// larger. A node in `moved`, where a drag has it, is there.
export const fitted = Effect.fnUntraced(function* (
  extent: CanvasRect,
  size: Size,
  { top, corner }: Over,
  dots: ReadonlyArray<Dot>,
  moved: ReadonlyMap<string, Place>
) {
  const clear = (fit: Viewport) => clears(fit, size, corner, dots, moved)
  const whole = yield* within(extent, size, { left: 0, top, bottom: 0 })
  if (yield* clear(whole)) return whole
  let best: Viewport | undefined
  for (const { left, bottom } of yield* roomsFor(corner)) {
    const fit = yield* within(extent, size, { left, top, bottom })
    const least = best?.zoom ?? whole.zoom * LEAST_PART
    if (fit.zoom > least && (yield* clear(fit))) best = fit
  }
  return best ?? whole
})
