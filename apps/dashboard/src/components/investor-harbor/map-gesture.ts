// Investor Harbor's one gesture: a press that waits for the click slop before it
// drags the node it is on, or else the map, and a pinch. The map's drag and
// pinch are ui-sdk's viewport's (map-canvas.ts), a node's map-drag.ts's. Its
// handlers are the frame's.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import { CLICK_SLOP } from "@/lib/bubble-drag"

// None; a press not yet past the click slop, which may still be a click on a
// node; a drag of a node, by its pointer's last event; a drag or pinch, handed to
// the viewport, and its pointers still down, each by its last event; or one just
// released, whose click the frame swallows.
type Gesture =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Pressed"; readonly press: PointerEvent }
  | { readonly _tag: "Dragging"; readonly last: PointerEvent }
  | {
      readonly _tag: "Moving"
      readonly pointers: ReadonlyMap<number, PointerEvent>
    }
  | { readonly _tag: "Released" }

const IDLE: Gesture = { _tag: "Idle" }

// The drag or pinch with `event` its pointer's last.
const moved = (
  pointers: ReadonlyMap<number, PointerEvent>,
  event: PointerEvent
) =>
  Effect.sync((): Gesture => ({
    _tag: "Moving",
    pointers: new Map([...pointers, [event.pointerId, event]]),
  }))

// A press where a pointer already down last was.
const pressAt = ({ pointerId, pointerType, clientX, clientY }: PointerEvent) =>
  Effect.sync(
    () =>
      new PointerEvent("pointerdown", {
        pointerId,
        pointerType,
        clientX,
        clientY,
      })
  )

// `halt` ends an ease where it is shown, `hold` hands the viewport a press, and
// `frame` is the element that hears the pointers. Of the nodes, `press` notes
// the one a press is on, `take` takes hold of it, if any, `carry` brings it to
// the pointer and `drop` leaves it.
export const makeGesture = (given: {
  readonly halt: () => void
  readonly hold: (press: PointerEvent) => void
  readonly frame: () => Element | null | undefined
  readonly nodes: {
    readonly press: (press: PointerEvent) => void
    readonly take: () => boolean
    readonly carry: (move: PointerEvent) => void
    readonly drop: () => void
  }
}) =>
  Effect.sync(() => {
    let gesture: Gesture = IDLE
    // Whether what isn't the gesture, as an ease or a wheel, has moved the map
    // since the gesture took hold of it.
    let shifted = false

    // Hands the pointers pressed at `presses` to the viewport, which drags or
    // pinches from where it is shown.
    const grab = (presses: ReadonlyArray<PointerEvent>) => {
      given.halt()
      shifted = false
      for (const press of presses) given.hold(press)
    }

    // Ends the viewport's drag or pinch by `pointers`: it ends one only on
    // its pointer's own end.
    const cancel = (pointers: Iterable<number>) => {
      for (const pointerId of pointers)
        given
          .frame()
          ?.dispatchEvent(new PointerEvent("pointercancel", { pointerId }))
    }

    // Takes the drag or pinch up again from where the map is shown, once it
    // has shifted in its hands: the viewport would drag it from where it was
    // first held.
    const regrab = (pointers: ReadonlyMap<number, PointerEvent>) => {
      cancel(pointers.keys())
      grab(
        Array.from(pointers.values(), (event) => Effect.runSync(pressAt(event)))
      )
    }

    // Makes a pinch of the pointer last at `one` and the one now at `other`.
    const pinch = (one: PointerEvent, other: PointerEvent) => {
      grab([one, other])
      gesture = {
        _tag: "Moving",
        pointers: new Map([
          [one.pointerId, one],
          [other.pointerId, other],
        ]),
      }
    }

    // A move of each gesture, the primary button, or a finger, `held` down or
    // not, and whether it started or ended a drag.
    const move = (
      { pointers }: Extract<Gesture, { _tag: "Moving" }>,
      event: PointerEvent,
      held: boolean
    ) => {
      if (!pointers.has(event.pointerId)) return false
      if (held) {
        if (shifted) regrab(pointers)
        gesture = Effect.runSync(moved(pointers, event))
      }
      // The button came up where the frame never heard it.
      else cancel([event.pointerId])
      return false
    }
    const drag = (
      { last }: Extract<Gesture, { _tag: "Dragging" }>,
      event: PointerEvent,
      held: boolean
    ) => {
      if (last.pointerId !== event.pointerId) return false
      if (held) {
        given.nodes.carry(event)
        gesture = { _tag: "Dragging", last: event }
        return false
      }
      // As above.
      given.nodes.drop()
      gesture = IDLE
      return true
    }
    const slip = (
      { press }: Extract<Gesture, { _tag: "Pressed" }>,
      event: PointerEvent,
      held: boolean
    ) => {
      if (press.pointerId !== event.pointerId) return false
      if (!held) {
        gesture = IDLE
        return false
      }
      const by = Math.hypot(
        event.clientX - press.clientX,
        event.clientY - press.clientY
      )
      if (by <= CLICK_SLOP) return false
      // Either drag captures the pointer, so a press that did before it was
      // one would never click its node.
      if (given.nodes.take()) {
        given.frame()?.setPointerCapture(event.pointerId)
        given.nodes.carry(event)
        gesture = { _tag: "Dragging", last: event }
        return true
      }
      // It starts from the press, and hears this move too once it bubbles.
      grab([press])
      gesture = Effect.runSync(moved(new Map(), event))
      return true
    }

    return {
      // Whether it drags a node, or drags or pinches the map.
      moving: () => gesture._tag === "Moving" || gesture._tag === "Dragging",
      // Told of a move of the map that isn't the gesture's.
      shift: Effect.sync(() => {
        shifted = true
      }),
      pointerdown(event: PointerEvent) {
        if (event.button !== 0) return
        // A second finger makes the press or drag a pinch at once; the
        // first finger, or a mouse, starts afresh.
        if (!event.isPrimary && gesture._tag === "Pressed") {
          pinch(gesture.press, event)
          return
        }
        if (!event.isPrimary && gesture._tag === "Dragging") {
          const { last } = gesture
          given.nodes.drop()
          pinch(Effect.runSync(pressAt(last)), event)
          return
        }
        if (!event.isPrimary && gesture._tag === "Moving") {
          grab([event])
          gesture = Effect.runSync(moved(gesture.pointers, event))
          return
        }
        if (gesture._tag === "Moving") cancel(gesture.pointers.keys())
        if (gesture._tag === "Dragging") given.nodes.drop()
        gesture = event.isPrimary ? { _tag: "Pressed", press: event } : IDLE
        if (event.isPrimary) given.nodes.press(event)
      },
      // Whether the move started or ended a drag.
      pointermove(event: PointerEvent) {
        const held = (event.buttons & 1) !== 0
        switch (gesture._tag) {
          case "Moving":
            return move(gesture, event, held)
          case "Dragging":
            return drag(gesture, event, held)
          case "Pressed":
            return slip(gesture, event, held)
          default:
            return false
        }
      },
      // Whether it ended a node's drag.
      pointerend(event: PointerEvent) {
        if (gesture._tag === "Pressed") {
          if (gesture.press.pointerId === event.pointerId) gesture = IDLE
          return false
        }
        if (gesture._tag === "Dragging") {
          if (gesture.last.pointerId !== event.pointerId) return false
          const released = event.type === "pointerup"
          if (released) given.nodes.carry(event)
          given.nodes.drop()
          gesture = released ? { _tag: "Released" } : IDLE
          return true
        }
        // The frame's capture is the viewport's own.
        if (gesture._tag !== "Moving" || event.type === "lostpointercapture")
          return false
        const pointers = new Map(gesture.pointers)
        pointers.delete(event.pointerId)
        gesture =
          pointers.size > 0
            ? { _tag: "Moving", pointers }
            : event.type === "pointerup"
              ? { _tag: "Released" }
              : IDLE
        return false
      },
      // A press not yet a drag isn't captured, so its pointerup may land
      // outside the frame: it ends on leaving.
      pointerleave() {
        if (gesture._tag === "Pressed") gesture = IDLE
      },
      // Whether the click is the one that ends a drag or pinch, swallowed.
      click(event: MouseEvent) {
        if (gesture._tag !== "Released") return false
        gesture = IDLE
        event.stopPropagation()
        return true
      },
    }
  })
