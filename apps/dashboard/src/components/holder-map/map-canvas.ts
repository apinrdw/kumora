// The Holder map's frame: ui-sdk's `createViewport` pans and zooms it (spec
// apinrdw/kumora#770, "Kept where ui-sdk's defaults differ"). Its drag,
// pinch and `+`/`-` are used as they are; what differs is held here: a
// press waits for the click slop before it drags, a plain wheel zooms, and
// `0` fits. A wheel, drag or pinch moves it at once; every other change of it
// eases (frame-loop.ts). Its nodes are one tab stop, and share one tooltip.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import {
  type CanvasRect,
  createRovingFocus,
  createViewport,
  definePrimitive,
  isFocusFromKeyboard,
  live,
  selects,
  spatialMove,
  type Viewport,
  type ViewportReason,
} from "@ui-sdk/core"
import type { TooltipController } from "@ui-sdk/core/tooltip"
import { Effect } from "effect"

import { CLICK_SLOP } from "@/lib/bubble-drag"
import type { Layout } from "@/lib/holder-map-layout"

import { makeFrameLoop } from "./frame-loop"
import { makeEmphasis, ringed } from "./map-emphasis"
import { putUpLeavers } from "./map-leavers"
import { jumps, morphOf, type Shown } from "./map-morph"
import {
  type Frame,
  type MapParts,
  mapParts,
  paintLinks,
  paintNodes,
  paintRing,
} from "./map-paint"
import { dotRadius, type Scene, type SceneNode } from "./map-scene"

// A plain wheel's zoom, per px of its delta.
const WHEEL_ZOOM = 0.0015
// A zoom's limits, in px per layout unit.
const MIN_ZOOM = 0.001
const MAX_ZOOM = 100
// The mouse picks the dot under it, else the nearest within this, in px.
const PICK_WITHIN = 48
// The room a reveal leaves round a dot, in px.
const REVEAL_PADDING = 32
// An ease of the viewport, and a morph, in ms.
const EASE = 300

type Size = { readonly width: number; readonly height: number }

type MapCanvasOptions = {
  // What a fit shows, in layout units; none while the map is laid out, when
  // the frame takes no gesture.
  extent?: CanvasRect
  // The frame's size in px, as laid out, with the extent: measuring it would
  // lay the page out again when React has just changed it. A change of it
  // refits the map, but one the reader has moved keeps its centre and scale.
  size?: Size
  // What else refits the map as it changes: an extent equal to the last one
  // doesn't.
  fitOn?: ReadonlyArray<unknown>
  // The nodes' one tooltip.
  tooltip?: TooltipController<string>
  // A node clicked, or pressed from the keyboard: whether it did anything.
  onActivate?: (id: string) => boolean
}

// The frame's one gesture: none; a press not yet past the click slop, which
// may still be a click on a node; a drag or pinch, handed to the viewport,
// and its pointers still down, each by its last event; or one just released,
// whose click the frame swallows.
type Gesture =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Pressed"; readonly press: PointerEvent }
  | {
      readonly _tag: "Moving"
      readonly pointers: ReadonlyMap<number, PointerEvent>
    }
  | { readonly _tag: "Released" }

type MapCanvasState = {
  // As shown, and where it is easing to: the same at rest.
  viewport: Viewport
  goal: Viewport
  // The node with the tab stop.
  focused: string | null
  // The node under the pointer or tapped, else the one focused from the
  // keyboard: it is ringed, labelled, and shows its tooltip.
  active: string | null
}

// What the map is told to draw.
type Picture = {
  readonly scene: Scene
  readonly layout: Layout
  // The node a search picked.
  readonly searched: string | undefined
}

// A picture as drawn now, on its way from the one before: its nodes by id,
// where each is and how far in, and the elements they are painted on; and
// those of what still leaves.
type Drawn = Picture &
  Shown & {
    readonly byId: ReadonlyMap<string, SceneNode>
    // Whether its morph, while one runs, moves nodes.
    readonly gliding: boolean
    readonly parts: MapParts
    readonly leaving: Scene
    readonly leavingParts: MapParts
  }

const NOTHING: Scene = { nodes: [], links: [] }
const UNSHOWN: Shown = { places: new Map(), presence: new Map() }

// The viewport until the first fit.
const UNFITTED: Viewport = { x: 0, y: 0, zoom: 1 }

// A viewport part of the way from one to another. Its zoom goes by equal
// factors, and each point of the map in a straight line on screen, so one that
// is still in both is still throughout.
const between = (from: Viewport, to: Viewport, done: number) =>
  Effect.sync((): Viewport => {
    if (done === 1) return to
    const factor = to.zoom / from.zoom
    const along =
      Math.abs(factor - 1) < 1e-6 ? done : (factor ** done - 1) / (factor - 1)
    return {
      x: from.x + (to.x - from.x) * along,
      y: from.y + (to.y - from.y) * along,
      zoom: from.zoom + (to.zoom - from.zoom) * along,
    }
  })

// The viewport that shows all of `extent`, centred.
const fitted = (
  { left, top, right, bottom }: CanvasRect,
  { width, height }: Size
) =>
  Effect.sync((): Viewport => {
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min(
          width / Math.max(right - left, 1),
          height / Math.max(bottom - top, 1)
        )
      )
    )
    return {
      x: width / 2 - ((left + right) / 2) * zoom,
      y: height / 2 - ((top + bottom) / 2) * zoom,
      zoom,
    }
  })

// The viewport that shows in a frame of `size` what it did in one of `was`,
// about the same centre.
const recentred = (viewport: Viewport, was: Size, size: Size) =>
  Effect.succeed<Viewport>({
    ...viewport,
    x: viewport.x + (size.width - was.width) / 2,
    y: viewport.y + (size.height - was.height) / 2,
  })

const sameViewport = (one: Viewport, other: Viewport) =>
  Effect.succeed(
    one.x === other.x && one.y === other.y && one.zoom === other.zoom
  )

// What the options refit by, as a list.
const fitBy = ({ extent, fitOn = [] }: MapCanvasOptions) =>
  Effect.succeed<ReadonlyArray<unknown>>(
    extent === undefined
      ? fitOn
      : [extent.left, extent.top, extent.right, extent.bottom, ...fitOn]
  )

// Whether the options now have something else to fit, or to fit on.
const refits = Effect.fnUntraced(function* (
  was: MapCanvasOptions,
  now: MapCanvasOptions
) {
  const before = yield* fitBy(was)
  const after = yield* fitBy(now)
  return (
    before.length !== after.length ||
    after.some((each, at) => each !== before[at])
  )
})

const resized = (was: Size | undefined, now: Size) =>
  Effect.succeed(was?.width !== now.width || was.height !== now.height)

const IDLE: Gesture = { _tag: "Idle" }

export const mapCanvas = definePrimitive({
  name: "holder-map-canvas",
  options: {
    extent: "value",
    size: "value",
    fitOn: "value",
    tooltip: "value",
    onActivate: "callback",
  },
  live: ["viewport", "goal", "active"],
  state: (_options: MapCanvasOptions): MapCanvasState => ({
    viewport: UNFITTED,
    goal: UNFITTED,
    focused: null,
    active: null,
  }),
  api: (context) => {
    let drawn: Drawn | undefined

    const loop = Effect.runSync(makeFrameLoop(() => paint()))
    context.onDestroy(() => Effect.runSync(loop.destroy))
    const ease = Effect.runSync(loop.tween(EASE))
    const emphasis = Effect.runSync(makeEmphasis(loop))
    const morph = Effect.runSync(loop.tween(EASE))
    const limits = {
      surface: () => context.element("root"),
      minZoom: () => MIN_ZOOM,
      maxZoom: () => MAX_ZOOM,
    }
    // Whether an ease, or a wheel, has moved the map since the gesture took
    // hold of it.
    let shifted = false
    // Whether the reader has moved the map since it was last fitted.
    let byReader = false
    // The viewport shown. What it is told it shows at once, from where an ease
    // has brought it.
    const viewport = createViewport(context, {
      ...limits,
      key: "viewport",
      set: (value) => {
        if (!Effect.runSync(sameViewport(value, viewport.get())))
          byReader = true
        Effect.runSync(ease.stop)
        context.store.set({ viewport: value, goal: value })
        return true
      },
    })
    // Eases from the viewport shown to `to`.
    const easeTo = (to: Viewport) => {
      const from = viewport.get()
      context.store.set({ goal: to })
      // Nothing shown yet to ease from.
      const jump = drawn === undefined
      const step = (done: number) => {
        shifted = true
        context.store.set({
          viewport: Effect.runSync(between(from, to, done)),
        })
      }
      Effect.runSync(ease.start(step, jump))
    }
    // What it is told the viewport eases to, so a zoom or a reveal during an
    // ease starts from its end.
    const goal = createViewport(context, {
      ...limits,
      key: "goal",
      set: (to) => {
        if (!Effect.runSync(sameViewport(to, goal.get()))) byReader = true
        easeTo(to)
        return true
      },
    })
    // Ends an ease where it is shown.
    const halt = () => {
      if (ease.running()) byReader = true
      Effect.runSync(ease.stop)
      context.store.set({ goal: viewport.get() })
    }
    let gesture: Gesture = IDLE

    const fit = (details?: { reason: ViewportReason; event?: Event }) => {
      const { extent, size } = context.options()
      if (extent === undefined || size === undefined) return
      goal.setViewport(Effect.runSync(fitted(extent, size)), details)
      byReader = false
    }

    // Takes a frame of `was` to one of `size` about the map's centre, an ease
    // going on to its end about it too.
    const recentre = (was: Size, size: Size) => {
      const { viewport: shown, goal: to } = context.store.get()
      const end = Effect.runSync(recentred(to, was, size))
      context.store.set({
        viewport: Effect.runSync(recentred(shown, was, size)),
        goal: end,
      })
      shifted = true
      if (ease.running()) easeTo(end)
    }

    let last: MapCanvasOptions = {}
    context.onOptions((options) => {
      const was = last
      last = options
      const { size } = options
      if (Effect.runSync(refits(was, options))) fit()
      else if (size && Effect.runSync(resized(was.size, size))) {
        if (byReader && was.size) recentre(was.size, size)
        else fit()
      }
    })

    const frameOf = ({ places, presence }: Drawn): Frame => ({
      zoom: context.store.get().viewport.zoom,
      places,
      presence,
      emphasis: emphasis.shown(),
    })

    // The whole picture, at the zoom now. A pan needs none: it moves the
    // world.
    const paint = () => {
      if (drawn === undefined) return
      const frame = frameOf(drawn)
      const { parts, scene, byId, leaving, leavingParts } = drawn
      Effect.runSync(paintLinks(leavingParts, leaving, frame))
      Effect.runSync(paintNodes(leavingParts, leaving.nodes, frame))
      Effect.runSync(paintLinks(parts, scene, frame))
      Effect.runSync(paintNodes(parts, scene.nodes, frame))
      const ring = Effect.runSync(
        ringed(frame.emphasis, context.store.get().active)
      )
      Effect.runSync(paintRing(parts, byId.get(ring ?? ""), frame))
    }
    // Emphasises the active node and the searched one.
    const emphasise = () => {
      if (drawn === undefined) return
      const { active } = context.store.get()
      const { scene, searched } = drawn
      Effect.runSync(emphasis.aim(scene, { active, searched }))
    }

    // Whether the last press was a finger's.
    let touched = false
    let hovered: string | null = null
    // The node a finger, which doesn't hover, tapped to no effect, until the
    // next press.
    let tapped: string | null = null
    let keyed: string | null = null

    const tell = (node: SceneNode, el: Element) => {
      // Read as it opens and as it moves: the node's place on the page then.
      const anchor = { getBoundingClientRect: () => el.getBoundingClientRect() }
      void context.options().tooltip?.open({ payload: node.text, anchor })
    }

    // Shows the active node's tooltip.
    const show = () => {
      const node = drawn?.byId.get(context.store.get().active ?? "")
      const el = node && drawn?.parts.nodes.get(node.id)
      if (node === undefined || el === undefined) {
        context.options().tooltip?.close()
        return
      }
      tell(node, el)
    }

    // Makes the node hovered, tapped or focused from the keyboard, in that
    // order, the active one.
    const activate = () => {
      const { active: before } = context.store.get()
      const active = hovered ?? tapped ?? keyed
      if (active === before) return
      context.store.set({ active })
      emphasise()
      show()
    }

    // The node a pointer at (x, y) on the page is on: the topmost dot under
    // it, else the one whose edge is nearest.
    const pick = (x: number, y: number) => {
      if (drawn === undefined) return null
      const { zoom } = viewport.get()
      const at = viewport.toCanvas(x, y)
      let under: string | null = null
      let nearest: string | null = null
      let least = PICK_WITHIN
      for (const node of drawn.scene.nodes) {
        const place = drawn.places.get(node.id) ?? node
        const away =
          Math.hypot(place.x - at.x, place.y - at.y) * zoom -
          dotRadius(node, zoom)
        if (away <= 0) under = node.id
        else if (away <= least) {
          if (away < least || nearest === null) nearest = node.id
          least = away
        }
      }
      return under ?? nearest
    }

    // Where the pointer last was, to pick again as the map moves under it; not
    // as a morph's nodes glide, which only pass under it.
    let pointer: { readonly x: number; readonly y: number } | undefined
    const hover = () => {
      hovered =
        pointer === undefined ||
        gesture._tag === "Moving" ||
        (drawn?.gliding === true && morph.running())
          ? null
          : pick(pointer.x, pointer.y)
      activate()
    }

    const roving = createRovingFocus<MapCanvasState, { focus: boolean }>(
      context,
      {
        slot: "node",
        key: "focused",
        preferred: ({ props }) => props.focus,
        claims: (_state, { props }) => props.focus,
        move: spatialMove({
          rect: (el, key) => {
            const at = drawn?.places.get(key)
            return at === undefined
              ? el.getBoundingClientRect()
              : { left: at.x, right: at.x, top: at.y, bottom: at.y }
          },
        }),
      }
    )

    // Draws `picture`, from what is shown now: a new layout's nodes glide, and
    // what it, or the Off list toggle, shows or hides fades.
    const morphTo = (picture: Picture, map: Element) => {
      const was = drawn
      const { scene, layout } = picture
      const laidOut = was?.layout !== layout
      const before = was
        ? {
            nodes: [...was.scene.nodes, ...was.leaving.nodes],
            links: [...was.scene.links, ...was.leaving.links],
          }
        : scene
      const { change, leaving, at } = Effect.runSync(
        morphOf(before, was ?? UNSHOWN, scene)
      )
      // A new layout's is a glide's, though nothing of it moves.
      const kind = laidOut || change === "glide" ? "glide" : "fade"
      const large =
        was !== undefined && Effect.runSync(jumps(was.scene, scene, kind))
      const jump = was === undefined || large || change === "none"
      const leave = (leavers: Scene, drawnOn: ReadonlyArray<MapParts>) => ({
        leaving: leavers,
        leavingParts: Effect.runSync(putUpLeavers(map, leavers, drawnOn)),
      })
      drawn = {
        ...picture,
        ...at(jump ? 1 : 0),
        ...leave(
          jump ? NOTHING : leaving,
          was ? [was.parts, was.leavingParts] : []
        ),
        byId: new Map(scene.nodes.map((node) => [node.id, node])),
        gliding: change === "glide",
        parts: Effect.runSync(mapParts(map)),
      }
      const step = (done: number) => {
        if (drawn === undefined) return
        drawn = { ...drawn, ...at(done) }
        if (done === 1) {
          drawn = { ...drawn, ...leave(NOTHING, []) }
          hover()
        }
        Effect.runSync(loop.paint)
      }
      Effect.runSync(morph.start(step, jump))
      if (morph.running()) paint()
      // Fitted at once, as the rest of it.
      if (large && laidOut) {
        Effect.runSync(ease.stop)
        shifted = true
        context.store.set({ viewport: goal.get() })
      }
    }

    // The node with the focus. One the browser takes the focus from as it is
    // removed keeps it until the draw that removed it is done.
    let holder: string | null = null
    // Keeps the focus on the map as the node with it leaves.
    const keepFocus = ({ byId, scene, parts }: Drawn) => {
      if (holder === null || byId.has(holder)) return
      holder = null
      const centre = scene.nodes.find(({ focus }) => focus)
      const { activeElement } = document
      if (centre && (activeElement ?? document.body) === document.body)
        parts.nodes.get(centre.id)?.focus()
    }

    let painted = context.store.get().viewport
    context.onDestroy(
      context.store.subscribe(() => {
        const { viewport: now } = context.store.get()
        if (now === painted) return
        const zoomed = now.zoom !== painted.zoom
        painted = now
        if (zoomed) Effect.runSync(loop.paint)
        hover()
      })
    )

    // Hands the pointers pressed at `presses` to the viewport, which drags or
    // pinches from where it is shown.
    const grab = (presses: ReadonlyArray<PointerEvent>) => {
      halt()
      shifted = false
      for (const press of presses) viewport.pointerdown(press)
    }

    // Ends the viewport's drag or pinch by `pointers`: it ends one only on
    // its pointer's own end.
    const cancel = (pointers: Iterable<number>) => {
      for (const pointerId of pointers)
        context
          .element("root")
          ?.dispatchEvent(new PointerEvent("pointercancel", { pointerId }))
    }

    // The drag or pinch with `event` its pointer's last.
    const moved = (
      pointers: ReadonlyMap<number, PointerEvent>,
      event: PointerEvent
    ): Gesture => ({
      _tag: "Moving",
      pointers: new Map([...pointers, [event.pointerId, event]]),
    })

    // Takes the drag or pinch up again from where it is shown, after an ease,
    // as by a key or a refit, or a wheel moved the map in its hands: the viewport would
    // drag it from where it was first held.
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
      viewport,
      // The zoom buttons'.
      goal,
      roving,
      fit: () => fit(),
      // Takes up `picture` as rendered, none until the first is laid out, and
      // paints it: React's markup has none of what a frame writes.
      draw(picture: Picture | undefined) {
        const map = context.element("root")
        if (picture === undefined || !map) return
        const { active } = context.store.get()
        const told = drawn?.byId.get(active ?? "")?.text
        if (drawn?.scene === picture.scene)
          drawn = { ...drawn, searched: picture.searched }
        else morphTo(picture, map)
        if (drawn === undefined) return
        if (keyed !== null && !drawn.byId.has(keyed)) keyed = null
        if (tapped !== null && !drawn.byId.has(tapped)) tapped = null
        keepFocus(drawn)
        hover()
        emphasise()
        // The same node's text may be another's by now: a refocus's holder is
        // the focus.
        const node = drawn.byId.get(active ?? "")
        const el = node && drawn.parts.nodes.get(node.id)
        if (
          el &&
          node.id === context.store.get().active &&
          node.text !== told &&
          context.options().tooltip?.isOpen()
        )
          tell(node, el)
      },
      focus(id: string, event: Event) {
        holder = id
        const node = drawn?.byId.get(id)
        if (node === undefined || !isFocusFromKeyboard()) return
        const { zoom } = goal.get()
        // Where a morph is taking it, as `goal` is where the viewport goes.
        const { x, y } = node
        const by = dotRadius(node, zoom) / zoom
        goal.reveal(
          { left: x - by, right: x + by, top: y - by, bottom: y + by },
          { padding: REVEAL_PADDING },
          { reason: "focus-in", event }
        )
        // A mouse left resting on the map doesn't outrank the keyboard.
        pointer = undefined
        hovered = null
        tapped = null
        keyed = id
        activate()
      },
      blur() {
        queueMicrotask(() => {
          const on = document.activeElement
          if (!on || on !== drawn?.parts.nodes.get(holder ?? "")) holder = null
        })
        keyed = null
        activate()
      },
      press(id: string, event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey) return false
        if (event.key !== "Enter" && event.key !== " ") return false
        event.preventDefault()
        if (!event.repeat) context.options().onActivate?.(id)
        return true
      },
      hover(event: PointerEvent) {
        // A finger doesn't hover, and a browser repeats a move the mouse
        // never made as what is under it moves.
        if (event.pointerType === "touch") return
        if (pointer?.x === event.clientX && pointer.y === event.clientY) return
        pointer = { x: event.clientX, y: event.clientY }
        tapped = null
        hover()
      },
      keydown(event: KeyboardEvent) {
        if (context.options().extent === undefined) return
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (event.key !== "0") {
          goal.keydown(event)
          return
        }
        event.preventDefault()
        fit({ reason: "zoom-key", event })
      },
      wheel(event: WheelEvent) {
        if (context.options().extent === undefined) return
        halt()
        shifted = true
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
        touched = event.pointerType === "touch"
        tapped = null
        activate()
        if (context.options().extent === undefined) return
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
          gesture = moved(gesture.pointers, event)
          return
        }
        if (gesture._tag === "Moving") cancel(gesture.pointers.keys())
        gesture = event.isPrimary ? { _tag: "Pressed", press: event } : IDLE
      },
      pointermove(event: PointerEvent) {
        const held = (event.buttons & 1) !== 0
        if (gesture._tag === "Moving") {
          const { pointers } = gesture
          if (!pointers.has(event.pointerId)) return
          if (held) {
            if (shifted) regrab(pointers)
            gesture = moved(pointers, event)
            return
          }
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
        grab([press])
        gesture = moved(new Map(), event)
        hover()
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
        pointer = undefined
        hover()
      },
      click(event: MouseEvent) {
        if (gesture._tag === "Released") {
          gesture = IDLE
          event.stopPropagation()
          return
        }
        if (drawn === undefined) return
        // A screen reader's click is on a node, at no point on the page.
        const on =
          event.detail === 0 && event.target instanceof Element
            ? event.target.closest<SVGElement>("[data-node]")?.dataset["node"]
            : undefined
        const id = on ?? pick(event.clientX, event.clientY)
        if (id === null || context.options().onActivate?.(id)) return
        if (on !== undefined || !touched) return
        // The press closed the tooltip, though its node may have stayed the
        // active one.
        tapped = id
        activate()
        show()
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
        const onMove = (event: PointerEvent) => {
          api.pointermove(event)
          api.hover(event)
        }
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
    world: slot({
      // The viewport's own `style` less its `--canvas-zoom`: nothing reads it,
      // and a CSS variable changed here has the browser match every rule of
      // the app again for all that is under it, 46 ms a frame at 1,000 nodes.
      live: live(({ viewport: { x, y, zoom } }) => ({
        style: `transform:translate(${x}px,${y}px) scale(${zoom});transform-origin:0 0`,
      })),
    }),
    // The texts', which are drawn in px.
    texts: slot({
      live: live(({ viewport: { x, y } }) => ({
        style: `transform:translate(${x}px,${y}px)`,
      })),
    }),
    node: slot<{ value: string; focus: boolean }>({
      props: { value: "string", focus: "boolean" },
      role: "button",
      focus: "roving",
      press: { none: "A click picks the nearest node, in the root's click." },
      selects: selects({ focused: ({ key }) => [key, null] }),
      attrs: (state, part) => ({
        "data-node": part.key,
        tabindex: part.api.roving.tabIndex(state, part),
      }),
      on: {
        keydown: (event, { el, api, key }) => {
          if (el && !api.press(key, event)) api.roving.keydown(event, el)
        },
        focus: (event, { api, key }) => api.focus(key, event),
        blur: (_event, { api }) => api.blur(),
      },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
})
