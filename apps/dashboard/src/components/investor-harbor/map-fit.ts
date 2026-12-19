// The viewports that fit Investor Harbor in its frame and that reveal a node of
// it, clear of the notes along the frame's top. A fit scales the drawing to
// the frame, up on a wide screen as well as down on a narrow one, and only its
// scale: the layout is the same at every width.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import type { CanvasRect, Viewport } from "@ui-sdk/core"
import { Effect } from "effect"

import type { Place } from "./map-paint"
import { dotRadius, labelReach, labelScale, type SceneNode } from "./map-scene"

// A zoom's limits, in px per layout unit.
export const MIN_ZOOM = 0.001
export const MAX_ZOOM = 100
// Between a dot and what lies over the frame's top, in px.
const GAP = 4
// Between a dot revealed and the frame's edges, in px.
const REVEAL_PADDING = 32

export type Size = { readonly width: number; readonly height: number }

// What lies over the frame, in px: so much of its top.
export interface Over {
  readonly top: number
}

type Dot = Pick<SceneNode, "id" | "x" | "y" | "radius" | "minRadius"> &
  Partial<Pick<SceneNode, "label" | "lines" | "stake" | "labelled" | "code">>

// A name under a dot (map-drawing.tsx, map-paint.ts), in px at a label scale
// of 1: from its dot's edge to its first line's middle, and how far its last
// line reaches below its own middle.
const NAME_GAP = 12
const NAME_BELOW = 8
// How many times a fit shrinks, by how much each, to keep the names in: to
// about four fifths of its scale, past which a crowded map's names would lie
// over each other more than they run out.
const SHRINKS = 6
const SHRINK = 0.96

// The dots whose names a fit shows under them: a labelled node's, but a
// stock's whose code its dot prints.
const namedOf = (dots: ReadonlyArray<Dot>) =>
  Effect.sync(() =>
    dots.flatMap((dot) =>
      dot.labelled && dot.label !== undefined && dot.label !== dot.code
        ? [{ ...dot, lines: dot.lines ?? [dot.label] }]
        : []
    )
  )

type Named = Effect.Success<ReturnType<typeof namedOf>>[number]

// Where the names of `named` reach at `zoom`, in px from the drawing's
// origin: left, right and down.
const namesAt = Effect.fnUntraced(function* (
  named: ReadonlyArray<Named>,
  moved: ReadonlyMap<string, Place>,
  zoom: number
) {
  const scale = labelScale(zoom)
  let left = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const dot of named) {
    const { half, below } = yield* labelReach(dot, scale)
    const at = moved.get(dot.id) ?? dot
    left = Math.min(left, at.x * zoom - half)
    right = Math.max(right, at.x * zoom + half)
    bottom = Math.max(
      bottom,
      at.y * zoom +
        dotRadius(dot, zoom) +
        (NAME_GAP + NAME_BELOW) * scale +
        below
    )
  }
  return { left, right, bottom }
})

// `fit` zoomed out, about the middle of the frame below `top`, until the
// names under its dots are inside it as well as the dots: at most so far,
// past which the names of a crowded map run out all the same.
const withNames = Effect.fnUntraced(function* (
  fit: Viewport,
  size: Size,
  top: number,
  named: ReadonlyArray<Named>,
  moved: ReadonlyMap<string, Place>
) {
  const inside = Effect.fnUntraced(function* ({ x, y, zoom }: Viewport) {
    const names = yield* namesAt(named, moved, zoom)
    return (
      x + names.left >= 0 &&
      x + names.right <= size.width &&
      y + names.bottom <= size.height
    )
  })
  const middle = { x: size.width / 2, y: (top + size.height) / 2 }
  let next = fit
  for (let at = 0; at < SHRINKS && !(yield* inside(next)); at++) {
    const zoom = next.zoom * SHRINK
    const by = zoom / fit.zoom
    next = {
      zoom,
      x: middle.x + (fit.x - middle.x) * by,
      y: middle.y + (fit.y - middle.y) * by,
    }
    const names = yield* namesAt(named, moved, zoom)
    // Moved sideways into the frame where it is now narrow enough.
    if (names.right - names.left <= size.width)
      next = {
        ...next,
        x: Math.min(Math.max(next.x, -names.left), size.width - names.right),
      }
  }
  return next
})

// The viewport that shows all of `extent` in the frame below `top`, as large
// as fits it.
const within = (extent: CanvasRect, { width, height }: Size, top: number) =>
  Effect.sync((): Viewport => {
    const room = Math.max(1, height - top)
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min(
          width / Math.max(extent.right - extent.left, 1),
          room / Math.max(extent.bottom - extent.top, 1)
        )
      )
    )
    return {
      x: width / 2 - ((extent.left + extent.right) / 2) * zoom,
      y: top + room / 2 - ((extent.top + extent.bottom) / 2) * zoom,
      zoom,
    }
  })

// The viewport that shows all of `extent` in the frame below what lies over
// its top, as large as fits it, and the names under its dots too. A node in
// `moved`, where a drag has it, is there.
export const fitted = Effect.fnUntraced(function* (
  extent: CanvasRect,
  size: Size,
  { top }: Over,
  dots: ReadonlyArray<Dot>,
  moved: ReadonlyMap<string, Place>
) {
  const fit = yield* within(extent, size, top)
  return yield* withNames(fit, size, top, yield* namedOf(dots), moved)
})

// How far a dot of `radius` at `at` is moved to be between `low` and `high`:
// no further than it must be, and to the middle where it is too big.
const shiftInto = (at: number, radius: number, low: number, high: number) =>
  Effect.succeed(
    high - low < radius * 2
      ? (low + high) / 2 - at
      : Math.max(0, low + radius - at) + Math.min(0, high - radius - at)
  )

// `viewport` panned no further than brings the dot into the frame, clear of
// what lies over its top.
export const revealed = Effect.fnUntraced(function* (
  viewport: Viewport,
  size: Size,
  { top }: Over,
  dot: Dot
) {
  const { zoom } = viewport
  const radius = dotRadius(dot, zoom)
  const x = viewport.x + dot.x * zoom
  const y = viewport.y + dot.y * zoom
  return {
    ...viewport,
    x:
      viewport.x +
      (yield* shiftInto(
        x,
        radius,
        REVEAL_PADDING,
        size.width - REVEAL_PADDING
      )),
    y:
      viewport.y +
      (yield* shiftInto(
        y,
        radius,
        Math.max(top + GAP, REVEAL_PADDING),
        size.height - REVEAL_PADDING
      )),
  }
})
