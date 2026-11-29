// The Holder map's one gesture: a press that waits for the click slop before it
// drags, and a pinch, each then ui-sdk's viewport's (map-canvas.ts). Its
// handlers are the frame's.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { Effect } from "effect"

import { CLICK_SLOP } from "@/lib/bubble-drag"

// None; a press not yet past the click slop, which may still be a click on a
// node; a drag or pinch, handed to the viewport, and its pointers still down,
// each by its last event; or one just released, whose click the frame swallows.
type Gesture =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Pressed"; readonly press: PointerEvent }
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

// `halt` ends an ease where it is shown, `hold` hands the viewport a press, and
// `frame` is the element that hears the pointers.
export const makeGesture = (given: {
  readonly halt: () => void
  readonly hold: (press: PointerEvent) => void
  readonly frame: () => Element | null | undefined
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
        Array.from(
          pointers.values(),
          ({ pointerId, pointerType, clientX, clientY }) =>
            new PointerEvent("pointerdown", {
              pointerId,
              pointerType,
              clientX,
              clientY,
            })
        )
      )
    }

    return {
      // Whether it drags or pinches the map.
      moving: () => gesture._tag === "Moving",
      // Told of a move of the map that isn't the gesture's.
      shift: Effect.sync(() => {
        shifted = true
      }),
      pointerdown(event: PointerEvent) {
        if (event.button !== 0) return
        // A second finger makes the press or drag a pinch at once; the
        // first finger, or a mouse, starts afresh.
        if (!event.isPrimary && gesture._tag === "Pressed") {
          const { press } = gesture
          grab([press, event])
          gesture = {
            _tag: "Moving",
            pointers: new Map([
              [press.pointerId, press],
              [event.pointerId, event],
            ]),
          }
          return
        }
        if (!event.isPrimary && gesture._tag === "Moving") {
          grab([event])
          gesture = Effect.runSync(moved(gesture.pointers, event))
          return
        }
        if (gesture._tag === "Moving") cancel(gesture.pointers.keys())
        gesture = event.isPrimary ? { _tag: "Pressed", press: event } : IDLE
      },
      // Whether the move made its press a drag.
      pointermove(event: PointerEvent) {
        const held = (event.buttons & 1) !== 0
        if (gesture._tag === "Moving") {
          const { pointers } = gesture
          if (!pointers.has(event.pointerId)) return false
          if (held) {
            if (shifted) regrab(pointers)
            gesture = Effect.runSync(moved(pointers, event))
            return false
          }
          // The button came up where the frame never heard it.
          cancel([event.pointerId])
          return false
        }
        if (gesture._tag !== "Pressed") return false
        const { press } = gesture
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
        // It captures the pointer, so a press handed over before it is a
        // drag would never click its node. It starts from the press, and
        // hears this move too once it bubbles.
        grab([press])
        gesture = Effect.runSync(moved(new Map(), event))
        return true
      },
      pointerend(event: PointerEvent) {
        if (gesture._tag === "Pressed") {
          if (gesture.press.pointerId === event.pointerId) gesture = IDLE
          return
        }
        if (gesture._tag !== "Moving") return
        const pointers = new Map(gesture.pointers)
        pointers.delete(event.pointerId)
        gesture =
          pointers.size > 0
            ? { _tag: "Moving", pointers }
            : event.type === "pointerup"
              ? { _tag: "Released" }
              : IDLE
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
