// The pointer on Market Bubbles' canvas (spec apinrdw/kumora#427, "Hover" and
// "Drag"; apinrdw/kumora#780, "Pointer"): which bubble it is on, and the one
// press that clicks or drags. Its handlers are the canvas's (bubble-map.ts).
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
import { bindDrag } from "@ui-sdk/core"
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { CLICK_SLOP, releaseVelocity, RETURN_FRAMES } from "@/lib/bubble-drag"

import { liftedCircle, type Body, type Held, type Room } from "./bubble-physics"

interface Point {
  readonly x: number
  readonly y: number
}

// A press, in CSS px within the canvas: what it is on, where it began, where
// the pointer is and how fast it moves (px a frame), and whether it has moved
// past a click.
interface Press {
  readonly on:
    | { readonly _tag: "Bubble"; readonly code: StockCode }
    | { readonly _tag: "Label"; readonly sector: SectorName }
  readonly from: Point
  x: number
  y: number
  vx: number
  vy: number
  at: number
  dragged: boolean
}

// A pointer's move, in ms, as one frame.
const FRAME_MS = 16

const within = (circle: Point & { readonly r: number }, at: Point) =>
  Effect.succeed(Math.hypot(circle.x - at.x, circle.y - at.y) <= circle.r)

const isClick = (from: Point, to: Point) =>
  Effect.succeed(Math.hypot(to.x - from.x, to.y - from.y) <= CLICK_SLOP)

// The bubble under a point: the active one while the point is inside its grown
// circle, so moving over it never flickers to a neighbour it covers, else the
// smallest when they overlap.
const bubbleAt = Effect.fnUntraced(function* (
  bodies: ReadonlyMap<StockCode, Body>,
  active: Body | undefined,
  at: Point,
  room: Room
) {
  if (active && (yield* within(yield* liftedCircle(active, room), at)))
    return active
  let found: Body | undefined
  for (const body of bodies.values())
    if (
      !body.leaving &&
      (found === undefined || body.r < found.r) &&
      (yield* within(body, at))
    )
      found = body
  return found
})

// A drag's bubble let go: it keeps a little of the drag's speed, none when the
// drag is cancelled, and eases home.
const fling = (body: Body, press: Press, canceled: boolean) =>
  Effect.map(
    releaseVelocity(canceled ? { vx: 0, vy: 0 } : press),
    ({ vx, vy }) => {
      body.vx = vx
      body.vy = vy
      body.returning = RETURN_FRAMES
    }
  )

// `changed` hears that what the pointer is on, or its drag, has changed, and
// `pick` the bubble a click opens, in a new tab or not. A label is above its
// cluster, so it is tried first.
export const makeBubblePointer = (given: {
  readonly surface: () => HTMLElement | undefined
  readonly bodies: ReadonlyMap<StockCode, Body>
  readonly room: () => Room
  readonly active: () => Body | undefined
  readonly labelAt: (x: number, y: number) => SectorName | undefined
  readonly changed: () => void
  readonly pick: (code: StockCode, newTab: boolean) => void
  readonly pickSector: (sector: SectorName) => void
}) =>
  Effect.sync(() => {
    const { bodies, labelAt, changed } = given
    let hovered: StockCode | undefined
    // The bubble a finger, which doesn't hover, tapped.
    let tapped: StockCode | undefined
    let overLabel = false
    let press: Press | undefined
    let stop: (() => void) | undefined
    let middle: { readonly code: StockCode; readonly from: Point } | undefined
    // Where the pointer last was, on the page.
    let last: Point | undefined

    const pointAt = (event: { clientX: number; clientY: number }): Point => {
      const box = given.surface()?.getBoundingClientRect()
      return {
        x: event.clientX - (box?.left ?? 0),
        y: event.clientY - (box?.top ?? 0),
      }
    }
    const bodyAt = (at: Point) =>
      Effect.runSync(bubbleAt(bodies, given.active(), at, given.room()))

    const letGo = () => {
      hovered = undefined
      tapped = undefined
      overLabel = false
    }

    const drag = (held: Press, event: PointerEvent) => {
      const at = pointAt(event)
      const spent = Math.max(1, event.timeStamp - held.at) / FRAME_MS
      held.vx = (at.x - held.x) / spent
      held.vy = (at.y - held.y) / spent
      held.x = at.x
      held.y = at.y
      held.at = event.timeStamp
      if (held.dragged || Effect.runSync(isClick(held.from, at))) return
      held.dragged = true
      letGo()
      changed()
    }

    // A finger's tap opens only the active bubble, and names any other.
    const click = (code: StockCode, event: PointerEvent) => {
      if (event.pointerType !== "touch" || given.active()?.code === code)
        return given.pick(code, event.ctrlKey || event.metaKey)
      hovered = undefined
      tapped = code
      changed()
    }

    const release = (event: PointerEvent, canceled: boolean) => {
      const held = press
      press = undefined
      stop = undefined
      if (held === undefined) return
      if (held.on._tag === "Label") {
        if (!canceled && Effect.runSync(isClick(held.from, pointAt(event))))
          given.pickSector(held.on.sector)
        return
      }
      const body = bodies.get(held.on.code)
      if (held.dragged) {
        if (body) Effect.runSync(fling(body, held, canceled))
        return changed()
      }
      if (body && !canceled) click(body.code, event)
    }

    const targetAt = (at: Point): Press["on"] | undefined => {
      const sector = labelAt(at.x, at.y)
      if (sector !== undefined) return { _tag: "Label", sector }
      const body = bodyAt(at)
      return body && { _tag: "Bubble", code: body.code }
    }

    // Ends a press as cancelled, for one whose end was never heard.
    const cancel = (event: PointerEvent) => {
      stop?.()
      release(event, true)
    }

    return {
      // The bubble it hovers or has tapped.
      pointed: () => hovered ?? tapped,
      // The bubble it drags, and where.
      held: (): Held | undefined =>
        press?.dragged === true && press.on._tag === "Bubble"
          ? { code: press.on.code, x: press.x, y: press.y }
          : undefined,
      cursor: () =>
        press?.dragged === true
          ? "grabbing"
          : hovered !== undefined || overLabel
            ? "pointer"
            : "default",
      letGo: Effect.sync(letGo),
      // Stops following a press, as the map goes.
      stop: Effect.sync(() => stop?.()),
      pointerdown(event: PointerEvent, el: HTMLElement) {
        if (event.button !== 0 || !event.isPrimary) return
        cancel(event)
        const at = pointAt(event)
        const on = targetAt(at)
        if (on === undefined) {
          if (event.pointerType !== "touch") return
          tapped = undefined
          return changed()
        }
        press = {
          on,
          from: at,
          ...at,
          vx: 0,
          vy: 0,
          at: event.timeStamp,
          dragged: false,
        }
        // Its own threshold is not CLICK_SLOP's circle.
        stop = bindDrag(el, event, {
          cancelOnEscape: true,
          onMove: (sample) => {
            if (press?.on._tag === "Bubble") drag(press, sample.event)
          },
          onEnd: release,
        })
      },
      pointermove(event: PointerEvent) {
        if (press !== undefined || event.pointerType === "touch") return
        // A browser repeats a move the mouse never made as what is under it
        // changes.
        if (last?.x === event.clientX && last.y === event.clientY) return
        last = { x: event.clientX, y: event.clientY }
        const at = pointAt(event)
        tapped = undefined
        hovered = bodyAt(at)?.code
        overLabel = hovered === undefined && labelAt(at.x, at.y) !== undefined
        changed()
      },
      // A finger leaves as it lifts: what its tap named stays.
      pointerleave(event: PointerEvent) {
        if (press !== undefined || event.pointerType === "touch") return
        letGo()
        last = undefined
        changed()
      },
      // A middle press on a bubble, which would scroll the page, and its click.
      mousedown(event: MouseEvent) {
        if (event.button !== 1) return
        const from = pointAt(event)
        const on = targetAt(from)
        middle = on?._tag === "Bubble" ? { code: on.code, from } : undefined
        if (middle) event.preventDefault()
      },
      auxclick(event: MouseEvent) {
        const pressed = middle
        if (event.button !== 1 || pressed === undefined) return
        middle = undefined
        if (Effect.runSync(isClick(pressed.from, pointAt(event))))
          given.pick(pressed.code, true)
      },
    }
  })
