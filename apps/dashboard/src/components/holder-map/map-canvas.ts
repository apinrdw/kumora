// The Holder map's frame: ui-sdk's `createViewport` pans and zooms it (spec
// apinrdw/kumora#770, "Kept where ui-sdk's defaults differ"). Its drag,
// pinch and `+`/`-` are used as they are; what differs is held here: a
// press waits for the click slop before it drags, a plain wheel zooms, and
// `0` fits.
import {
  type CanvasRect,
  type ChangeDetails,
  createChange,
  createViewport,
  definePrimitive,
  type Viewport,
  type ViewportReason,
} from "@ui-sdk/core"

import { CLICK_SLOP } from "@/lib/bubble-drag"

// A plain wheel's zoom, per px of its delta.
const WHEEL_ZOOM = 0.0015
// A zoom's limits, in px per layout unit.
const MIN_ZOOM = 0.001
const MAX_ZOOM = 100

type MapCanvasOptions = {
  // What a fit shows, in layout units; none while the map is laid out, when
  // the frame takes no gesture.
  extent?: CanvasRect
  // What else refits the map as it changes: an extent equal to the last one
  // doesn't.
  fitOn?: ReadonlyArray<unknown>
  onViewportChange?: (
    viewport: Viewport,
    details: ChangeDetails<ViewportReason>
  ) => void
}

// The frame's one gesture: none; a press not yet past the click slop, which
// may still be a click on a node; a drag or pinch, handed to the viewport,
// and its pointers still down; or one just released, whose click the frame
// swallows.
type Gesture =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Pressed"; readonly press: PointerEvent }
  | { readonly _tag: "Moving"; readonly pointers: ReadonlySet<number> }
  | { readonly _tag: "Released" }

// The viewport until the first fit.
export const UNFITTED: Viewport = { x: 0, y: 0, zoom: 1 }

const IDLE: Gesture = { _tag: "Idle" }

export const mapCanvas = definePrimitive({
  name: "holder-map-canvas",
  options: { extent: "value", fitOn: "value", onViewportChange: "callback" },
  live: ["viewport"],
  state: (_options: MapCanvasOptions) => ({
    viewport: UNFITTED,
  }),
  api: (context) => {
    const change = createChange(context)
    const viewport = createViewport(context, {
      key: "viewport",
      surface: () => context.element("root"),
      set: (value, details) => change("viewport", value, details),
      minZoom: () => MIN_ZOOM,
      maxZoom: () => MAX_ZOOM,
    })
    let gesture: Gesture = IDLE

    const fit = (details?: { reason: ViewportReason; event?: Event }) => {
      const { extent } = context.options()
      if (extent === undefined) return
      viewport.fit(extent, { padding: 0, maxZoom: MAX_ZOOM }, details)
    }

    let last: MapCanvasOptions = {}
    context.onOptions((options) => {
      const { extent, fitOn } = options
      const same =
        extent?.left === last.extent?.left &&
        extent?.top === last.extent?.top &&
        extent?.right === last.extent?.right &&
        extent?.bottom === last.extent?.bottom &&
        fitOn?.length === last.fitOn?.length &&
        (fitOn ?? []).every((each, at) => each === last.fitOn?.[at])
      last = options
      if (!same) fit()
    })

    // Ends the viewport's drag or pinch by `pointers`: it ends one only on
    // its pointer's own end.
    const cancel = (pointers: Iterable<number>) => {
      for (const pointerId of pointers)
        context
          .element("root")
          ?.dispatchEvent(new PointerEvent("pointercancel", { pointerId }))
    }

    return {
      viewport,
      fit: () => fit(),
      keydown(event: KeyboardEvent) {
        if (context.options().extent === undefined) return
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (event.key !== "0") {
          viewport.keydown(event)
          return
        }
        event.preventDefault()
        fit({ reason: "zoom-key", event })
      },
      wheel(event: WheelEvent) {
        if (context.options().extent === undefined) return
        // A trackpad's pinch, which browsers send as Ctrl.
        if (event.ctrlKey || event.metaKey) {
          viewport.wheel(event)
          return
        }
        event.preventDefault()
        viewport.zoomBy(
          Math.exp(-event.deltaY * WHEEL_ZOOM),
          { x: event.clientX, y: event.clientY },
          { reason: "wheel", event }
        )
      },
      pointerdown(event: PointerEvent) {
        if (context.options().extent === undefined) return
        if (event.button !== 0) return
        // A second finger makes the press or drag a pinch at once; the
        // first finger, or a mouse, starts afresh.
        if (!event.isPrimary && gesture._tag === "Pressed") {
          viewport.pointerdown(gesture.press)
          viewport.pointerdown(event)
          gesture = {
            _tag: "Moving",
            pointers: new Set([gesture.press.pointerId, event.pointerId]),
          }
          return
        }
        if (!event.isPrimary && gesture._tag === "Moving") {
          viewport.pointerdown(event)
          gesture = {
            _tag: "Moving",
            pointers: new Set([...gesture.pointers, event.pointerId]),
          }
          return
        }
        if (gesture._tag === "Moving") cancel(gesture.pointers)
        gesture = event.isPrimary ? { _tag: "Pressed", press: event } : IDLE
      },
      pointermove(event: PointerEvent) {
        const held = (event.buttons & 1) !== 0
        if (gesture._tag === "Moving") {
          if (held || !gesture.pointers.has(event.pointerId)) return
          // The button came up where the frame never heard it.
          cancel([event.pointerId])
          return
        }
        if (gesture._tag !== "Pressed") return
        const { press } = gesture
        if (press.pointerId !== event.pointerId) return
        if (!held) {
          gesture = IDLE
          return
        }
        const by = Math.hypot(
          event.clientX - press.clientX,
          event.clientY - press.clientY
        )
        if (by <= CLICK_SLOP) return
        // It captures the pointer, so a press handed over before it is a
        // drag would never click its node. It starts from the press, and
        // hears this move too once it bubbles.
        viewport.pointerdown(press)
        gesture = { _tag: "Moving", pointers: new Set([press.pointerId]) }
      },
      pointerend(event: PointerEvent) {
        if (gesture._tag === "Pressed") {
          if (gesture.press.pointerId === event.pointerId) gesture = IDLE
          return
        }
        if (gesture._tag !== "Moving") return
        const pointers = new Set(gesture.pointers)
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
      click(event: MouseEvent) {
        if (gesture._tag !== "Released") return
        gesture = IDLE
        event.stopPropagation()
      },
    }
  },
  slots: (slot) => ({
    root: slot({
      on: {
        pointerdown: (event, { api }) => api.pointerdown(event),
        pointerup: (event, { api }) => api.pointerend(event),
        pointercancel: (event, { api }) => api.pointerend(event),
        pointerleave: (_event, { api }) => api.pointerleave(),
        keydown: (event, { api }) => api.keydown(event),
      },
      // In the capture phase: a move before the viewport hears it, so the
      // one that starts a drag pans by it too; and the click that ends a
      // drag before a node hears it, wherever the browser sends it. React's
      // own wheel listener is passive, and the page would scroll.
      bind: (el, { api }) => {
        const onMove = (event: PointerEvent) => api.pointermove(event)
        const onClick = (event: MouseEvent) => api.click(event)
        const onWheel = (event: WheelEvent) => api.wheel(event)
        el.addEventListener("pointermove", onMove, true)
        el.addEventListener("click", onClick, true)
        el.addEventListener("wheel", onWheel, { passive: false })
        return () => {
          el.removeEventListener("pointermove", onMove, true)
          el.removeEventListener("click", onClick, true)
          el.removeEventListener("wheel", onWheel)
        }
      },
    }),
  }),
})
