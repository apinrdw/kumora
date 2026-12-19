// The viewports that fit Investor Harbor in its frame and that reveal a node of
// it, clear of what lies over it: the view's buttons and the notes along the
// top, and the legend in the bottom left corner.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import type { CanvasRect, Viewport } from "@ui-sdk/core"
import { Effect } from "effect"

import type { Place } from "./map-paint"
import { dotRadius, labelReach, type SceneNode } from "./map-scene"

// A zoom's limits, in px per layout unit.
export const MIN_ZOOM = 0.001
export const MAX_ZOOM = 100
// How many parts of the corner a fit tries to leave, beside it or above it.
const PARTS = 8
// The least part of its scale a fit gives up to clear the corner: below it, as
// with the legend open on a phone, it goes under the corner.
const LEAST_PART = 0.5
// Between a dot and what lies over the frame, in px.
const GAP = 4
// Between a dot revealed and the frame's edges, in px.
const REVEAL_PADDING = 32

export type Size = { readonly width: number; readonly height: number }

// What lies over the frame, in px: so much of its top, and a box in its bottom
// left corner.
export interface Over {
  readonly top: number
  readonly corner: Size
}

type Dot = Pick<SceneNode, "id" | "x" | "y" | "radius" | "minRadius"> &
  Partial<Pick<SceneNode, "label" | "lines" | "stake" | "labelled" | "code">>

// A name under a dot (map-drawing.tsx, map-paint.ts), in px: from its dot's
// edge to its first line's middle, and how far its last line reaches below
// its own middle.
const NAME_GAP = 12
const NAME_BELOW = 8
// How many times a fit shrinks, by how much each, to keep the names in: to
// about four fifths of its scale, past which a crowded map's names would lie
// over each other more than they run out.
const SHRINKS = 6
const SHRINK = 0.96

// The dots whose names a fit shows under them, each with how far its label
// reaches in px: a labelled node's, but a stock's whose code its dot prints.
const namedOf = (dots: ReadonlyArray<Dot>) =>
  dots.flatMap((dot) =>
    dot.labelled && dot.label !== undefined && dot.label !== dot.code
      ? [{ dot, ...labelReach({ ...dot, lines: dot.lines ?? [dot.label] }) }]
      : []
  )

type Named = ReturnType<typeof namedOf>[number]

// A part of the frame: right of `left`, below `top` and above `bottom`, in px.
type Part = {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

// How far past the part of the frame the names of `named` run at `zoom`, in
// px, each side, and where in the frame they lie between.
const namesAt = (
  named: ReadonlyArray<Named>,
  moved: ReadonlyMap<string, Place>,
  zoom: number
) => {
  let left = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const { dot, half, below } of named) {
    const at = moved.get(dot.id) ?? dot
    left = Math.min(left, at.x * zoom - half)
    right = Math.max(right, at.x * zoom + half)
    bottom = Math.max(
      bottom,
      at.y * zoom + dotRadius(dot, zoom) + NAME_GAP + below + NAME_BELOW
    )
  }
  return { left, right, bottom }
}

// `fit` zoomed out, about the middle of the part, until the names under its
// dots are inside the part as well as the dots: at most so far, past which
// the names of a crowded map run out all the same.
const withNames = (
  fit: Viewport,
  size: Size,
  part: Part,
  named: ReadonlyArray<Named>,
  moved: ReadonlyMap<string, Place>
) =>
  Effect.sync((): Viewport => {
    if (named.length === 0) return fit
    const low = Math.max(part.left, 0)
    const high = size.height - part.bottom
    const inside = ({ x, y, zoom }: Viewport) => {
      const names = namesAt(named, moved, zoom)
      return (
        x + names.left >= low &&
        x + names.right <= size.width &&
        y + names.bottom <= high
      )
    }
    if (inside(fit)) return fit
    let next = fit
    for (let at = 0; at < SHRINKS && !inside(next); at++) {
      const zoom = next.zoom * SHRINK
      const by = zoom / fit.zoom
      const middle = { x: (low + size.width) / 2, y: (part.top + high) / 2 }
      next = {
        zoom,
        x: middle.x + (fit.x - middle.x) * by,
        y: middle.y + (fit.y - middle.y) * by,
      }
      const names = namesAt(named, moved, zoom)
      // Moved sideways into the part where it is now narrow enough.
      const span = names.right - names.left
      if (span <= size.width - low)
        next = {
          ...next,
          x: Math.min(
            Math.max(next.x, low - names.left),
            size.width - names.right
          ),
        }
    }
    return next
  })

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

// The parts of the frame that nothing lies over, which a fit keeps its dots in
// and a reveal brings one into: above the corner, and beside it. They go on
// past the frame's edges.
const clearParts = (size: Size, { top, corner }: Over) =>
  Effect.succeed([
    {
      left: -Infinity,
      top: top + GAP,
      bottom: size.height - corner.height - GAP,
    },
    { left: corner.width + GAP, top: top + GAP, bottom: Infinity },
  ])

// Whether no dot is under the corner.
const clears = Effect.fnUntraced(function* (
  { x, y, zoom }: Viewport,
  size: Size,
  over: Over,
  dots: ReadonlyArray<Dot>,
  moved: ReadonlyMap<string, Place>
) {
  const parts = yield* clearParts(size, over)
  return dots.every((dot) => {
    const at = moved.get(dot.id) ?? dot
    const radius = dotRadius(dot, zoom)
    return parts.some(
      ({ left, bottom }) =>
        x + at.x * zoom - radius >= left && y + at.y * zoom + radius <= bottom
    )
  })
})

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
  over: Over,
  dots: ReadonlyArray<Dot>,
  moved: ReadonlyMap<string, Place>
) {
  const { top, corner } = over
  const clear = (fit: Viewport) => clears(fit, size, over, dots, moved)
  const named = namedOf(dots)
  const fitIn = Effect.fnUntraced(function* (part: Part) {
    const fit = yield* within(extent, size, part)
    return yield* withNames(fit, size, part, named, moved)
  })
  const whole = yield* fitIn({ left: 0, top, bottom: 0 })
  if (yield* clear(whole)) return whole
  let best: Viewport | undefined
  for (const { left, bottom } of yield* roomsFor(corner)) {
    const fit = yield* fitIn({ left, top, bottom })
    const least = best?.zoom ?? whole.zoom * LEAST_PART
    if (fit.zoom > least && (yield* clear(fit))) best = fit
  }
  return best ?? whole
})

// How far a dot of `radius` at `at` is moved to be between `low` and `high`:
// no further than it must be, and to the middle where it is too big.
const shiftInto = (at: number, radius: number, low: number, high: number) =>
  Effect.succeed(
    high - low < radius * 2
      ? (low + high) / 2 - at
      : Math.max(0, low + radius - at) + Math.min(0, high - radius - at)
  )

// `viewport` panned no further than brings the dot into the frame clear of what
// lies over it: above the corner or beside it, the nearer of those with room for
// it, and with room in neither, as with the legend open on a small phone, under
// the corner.
export const revealed = Effect.fnUntraced(function* (
  viewport: Viewport,
  size: Size,
  over: Over,
  dot: Dot
) {
  const { zoom } = viewport
  const radius = dotRadius(dot, zoom)
  const x = viewport.x + dot.x * zoom
  const y = viewport.y + dot.y * zoom
  const right = size.width - REVEAL_PADDING
  const inFrame = (part: { left: number; top: number; bottom: number }) => ({
    left: Math.max(part.left, REVEAL_PADDING),
    top: Math.max(part.top, REVEAL_PADDING),
    bottom: Math.min(part.bottom, size.height - REVEAL_PADDING),
  })
  const parts = (yield* clearParts(size, over)).map(inFrame)
  const roomy = parts.filter(
    ({ left, top, bottom }) =>
      Math.min(right - left, bottom - top) >= radius * 2
  )
  const whole = inFrame({ left: 0, top: over.top + GAP, bottom: size.height })
  const shifts = yield* Effect.forEach(
    roomy.length > 0 ? roomy : [whole],
    ({ left, top, bottom }) =>
      Effect.all({
        x: shiftInto(x, radius, left, right),
        y: shiftInto(y, radius, top, bottom),
      })
  )
  const least = shifts.reduce((one, other) =>
    Math.hypot(other.x, other.y) < Math.hypot(one.x, one.y) ? other : one
  )
  return { ...viewport, x: viewport.x + least.x, y: viewport.y + least.y }
})
