// Investor Harbor's frame: ui-sdk's `createViewport` pans and zooms it (spec
// apinrdw/kumora#770, "Kept where ui-sdk's defaults differ"). Its drag,
// pinch and `+`/`-` are used as they are; what differs is held here: a
// press waits for the click slop before it drags (map-gesture.ts), one on a
// node drags the node (map-drag.ts), a plain wheel zooms, and `0` fits. A wheel, drag or pinch moves it at once, as do
// the first fit, a resize of a map the reader moved and the fit of a glide
// over its limit; every other change of it eases (frame-loop.ts). Its nodes
// are one tab stop, and share one tooltip.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
//
// Decision: a click on Investor Harbor selects a node, and a refocus is asked for
// (apps/dashboard/docs/adr/0169-a-click-on-investor-harbor-selects-a-node-and-a-refocus-is-asked-for.md)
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

import type { Layout } from "@/lib/investor-harbor-layout"

import { EASE, jumps, makeFrameLoop } from "./frame-loop"
import { makeDrag } from "./map-drag"
import { makeEmphasis, ringed } from "./map-emphasis"
import { fitted, MAX_ZOOM, MIN_ZOOM, revealed, type Size } from "./map-fit"
import { makeGesture } from "./map-gesture"
import { putUpLeavers } from "./map-leavers"
import { morphOf, type Shown } from "./map-morph"
import {
  type Frame,
  type MapParts,
  mapParts,
  type Place,
  paintLinks,
  paintNodes,
  paintRing,
  paintRings,
} from "./map-paint"
import { dotDistance, type Scene, type SceneNode } from "./map-scene"

// A plain wheel's zoom, per px of its delta.
const WHEEL_ZOOM = 0.0015
// The mouse picks the dot under it, else the nearest within this, in px.
const PICK_WITHIN = 48

type MapCanvasOptions = {
  // What a fit shows, in layout units; none while the map is laid out, when
  // the frame takes no gesture.
  extent?: CanvasRect
  // The same with nodes where a drag has moved them, by id.
  extentOver?: (moved: ReadonlyMap<string, Place>) => CanvasRect | undefined
  // What nodes are dragged over: as it changes they go back to their own
  // places, and the map is refitted if any was away from its own. Compared as
  // `fitOn` is.
  dragOn?: ReadonlyArray<unknown>
  // The frame's size in px, as laid out, with the extent: measuring it would
  // lay the page out again when React has just changed it. A change of it
  // refits the map, but one the reader has moved keeps its centre and scale
  // unless `dragOn` refits it.
  size?: Size
  // The px of the frame's top that something lies over, which a fit and a
  // reveal keep clear of, compared as `size` is.
  // A map the reader has moved stays as it is as it changes.
  overTop?: number
  // What is to be drawn, whose dots a fit keeps out from under it.
  scene?: Scene
  // What else refits the map as it changes: an extent equal to the last one
  // doesn't.
  fitOn?: ReadonlyArray<unknown>
  // The nodes' one tooltip.
  tooltip?: TooltipController<string>
  // A node clicked, or pressed from the keyboard, or none for a click on
  // empty map.
  onSelect?: (id: string | null) => void
  // A node double-clicked.
  onRefocus?: (id: string) => void
  // The active node, as it changes.
  onActive?: (id: string | null) => void
}

type MapCanvasState = {
  // As shown, and where it is easing to: the same at rest.
  viewport: Viewport
  goal: Viewport
  // The node with the tab stop.
  focused: string | null
  // The node under the pointer or tapped, else the side panel's, else the one
  // focused from the keyboard: it is ringed and labelled, and shows its
  // tooltip, the panel's none.
  active: string | null
}

// What the map is told to draw.
type Picture = {
  readonly scene: Scene
  readonly layout: Layout
  // The node a search picked.
  readonly searched: string | undefined
  // The node selected.
  readonly selected?: string | undefined
}

// A picture as drawn now, on its way from the one before: its nodes by id,
// where each is and how far in, and the elements they are painted on; and
// those of what still leaves. `base` is where each would be but for a drag.
type Drawn = Picture &
  Shown & {
    readonly byId: ReadonlyMap<string, SceneNode>
    readonly base: ReadonlyMap<string, Place>
    // Whether its morph, while one runs, moves nodes.
    readonly gliding: boolean
    readonly parts: MapParts
    readonly leaving: Scene
    readonly leavingParts: MapParts
  }

const NOTHING: Scene = { rings: [], nodes: [], links: [] }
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

const differs = (
  before: ReadonlyArray<unknown>,
  after: ReadonlyArray<unknown>
) =>
  Effect.succeed(
    before.length !== after.length ||
      after.some((each, at) => each !== before[at])
  )

// Whether the options now have something else to fit, or to fit on.
const refits = Effect.fnUntraced(function* (
  was: MapCanvasOptions,
  now: MapCanvasOptions
) {
  return yield* differs(yield* fitBy(was), yield* fitBy(now))
})

const resized = (was: Size | undefined, now: Size) =>
  Effect.succeed(was?.width !== now.width || was.height !== now.height)

// Whether something else lies over the map than did.
const uncovered = (was = 0, now = 0) => Effect.succeed(was !== now)

// What of the options changed that a fit goes by: what it fits, or the frame it
// fits it in.
const changeOf = Effect.fnUntraced(function* (
  was: MapCanvasOptions,
  now: MapCanvasOptions
) {
  if (yield* refits(was, now)) return "extent"
  const changed =
    (now.size !== undefined && (yield* resized(was.size, now.size))) ||
    (yield* uncovered(was.overTop, now.overTop))
  return changed ? "frame" : undefined
})

export const mapCanvas = definePrimitive({
  // The bench finds the frame by it (apps/e2e/bench/investor-harbor.bench.ts).
  name: "investor-harbor-canvas",
  options: {
    extent: "value",
    extentOver: "callback",
    dragOn: "value",
    size: "value",
    overTop: "value",
    scene: "value",
    fitOn: "value",
    tooltip: "value",
    onSelect: "callback",
    onRefocus: "callback",
    onActive: "callback",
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
        Effect.runSync(gesture.shift)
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
    const gesture = Effect.runSync(
      makeGesture({
        halt,
        hold: (press) => viewport.pointerdown(press),
        frame: () => context.element("root"),
        nodes: {
          press: (event) => {
            const id = under(event.clientX, event.clientY)
            drag.press(
              drawn?.byId.get(id ?? ""),
              viewport.toCanvas(event.clientX, event.clientY)
            )
          },
          take: () => drag.take(),
          carry: (event) => {
            carried = { x: event.clientX, y: event.clientY }
            carry()
          },
          drop: () => drag.drop(),
        },
      })
    )

    // Draws each node where a drag has it, over where it would be.
    const overlay = () => {
      if (drawn !== undefined)
        drawn = { ...drawn, places: drag.over(drawn.base) }
    }
    const drag = Effect.runSync(
      makeDrag({
        loop,
        drawn: () => drawn,
        zoom: () => viewport.get().zoom,
        changed: overlay,
        rested: () => hover(),
      })
    )
    // Where the pointer that drags a node was last, to bring the node to it
    // again as the map moves under it.
    let carried = { x: 0, y: 0 }
    const carry = () => {
      if (drag.held() !== undefined)
        drag.carry(viewport.toCanvas(carried.x, carried.y))
    }
    // Lets go of what a drag holds and has moved, each shown where it was.
    const release = () => {
      if (drawn !== undefined) drawn = { ...drawn, base: drawn.places }
      Effect.runSync(drag.clear)
    }

    // Refitted, with the nodes a drag has moved where they are.
    const refit = (details?: { reason: ViewportReason; event?: Event }) => {
      const { extent, extentOver, size, scene } = context.options()
      const { overTop = 0 } = context.options()
      if (extent === undefined || size === undefined) return
      const moved = drag.moved()
      const shown = (moved.size > 0 && extentOver?.(moved)) || extent
      const dots = scene?.nodes ?? []
      const fit = Effect.runSync(fitted(shown, size, overTop, dots, moved))
      goal.setViewport(fit, details)
      byReader = false
    }
    // Brings a node into view.
    const reveal = (node: SceneNode, event: Event) => {
      const { size, overTop = 0 } = context.options()
      if (size === undefined) return
      const to = Effect.runSync(revealed(goal.get(), size, overTop, node))
      goal.setViewport(to, { reason: "focus-in", event })
    }
    // The reader's Fit, which puts the nodes a drag has moved back.
    const fit = (details?: { reason: ViewportReason; event?: Event }) => {
      const map = context.element("root")
      if (drag.active() && drawn !== undefined && map) {
        release()
        morphTo(drawn, map)
        hover()
      }
      refit(details)
    }

    // Takes a frame of `was` to one of `size` about the map's centre, an ease
    // going on to its end about it too.
    const recentre = (was: Size, size: Size) => {
      if (!Effect.runSync(resized(was, size))) return
      const { viewport: shown, goal: to } = context.store.get()
      const end = Effect.runSync(recentred(to, was, size))
      context.store.set({
        viewport: Effect.runSync(recentred(shown, was, size)),
        goal: end,
      })
      Effect.runSync(gesture.shift)
      if (ease.running()) easeTo(end)
    }

    let last: MapCanvasOptions = {}
    context.onOptions((options) => {
      const was = last
      last = options
      const { size, dragOn = [] } = options
      const other = Effect.runSync(differs(was.dragOn ?? [], dragOn))
      // Nodes about to go home, so a fit to where a drag had them is stale.
      const home = other && drag.active()
      // What is drawn next starts from where each is shown.
      if (other) release()
      const change = Effect.runSync(changeOf(was, options))
      if (change === undefined && !home) return
      if (change === "frame" && !home && byReader && was.size && size)
        recentre(was.size, size)
      else refit()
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
      Effect.runSync(paintRings(leavingParts, leaving.rings, frame))
      Effect.runSync(paintRings(parts, scene.rings, frame))
      Effect.runSync(paintLinks(leavingParts, leaving, frame))
      Effect.runSync(paintNodes(leavingParts, leaving.nodes, frame))
      Effect.runSync(paintLinks(parts, scene, frame))
      Effect.runSync(paintNodes(parts, scene.nodes, frame))
      const ring = Effect.runSync(
        ringed(frame.emphasis.active, context.store.get().active)
      )
      Effect.runSync(paintRing(parts, byId.get(ring ?? ""), frame))
      const selection = Effect.runSync(
        ringed(frame.emphasis.selected, drawn.selected)
      )
      Effect.runSync(
        paintRing(parts, byId.get(selection ?? ""), frame, "selected")
      )
    }
    // The node `aria-current` was last written on.
    let current: string | undefined
    // Emphasises the active node, the searched one and the selected one, and
    // names the selected one to a screen reader.
    const emphasise = () => {
      if (drawn === undefined) return
      const { active } = context.store.get()
      const { scene, searched, selected, parts } = drawn
      Effect.runSync(emphasis.aim(scene, { active, searched, selected }))
      const now = selected !== undefined && drawn.byId.has(selected)
      if (current !== undefined && current !== selected)
        parts.nodes.get(current)?.removeAttribute("aria-current")
      current = now ? selected : undefined
      if (current !== undefined)
        parts.nodes.get(current)?.setAttribute("aria-current", "true")
    }

    // Whether the last press was a finger's.
    let touched = false
    let hovered: string | null = null
    // The node a finger, which doesn't hover, tapped to no effect, until the
    // next press.
    let tapped: string | null = null
    let keyed: string | null = null
    // The node of the side panel's row that is hovered or focused.
    let pointed: string | null = null
    // The active node's, if it shows its tooltip.
    let telling: string | null = null

    const tell = (node: SceneNode, el: Element) => {
      // Read as it opens and as it moves: the node's place on the page then.
      const anchor = { getBoundingClientRect: () => el.getBoundingClientRect() }
      void context.options().tooltip?.open({ payload: node.text, anchor })
    }

    // Shows the active node's tooltip; none of one being dragged.
    const show = () => {
      const node = drawn?.byId.get(telling ?? "")
      const el = node && drawn?.parts.nodes.get(node.id)
      const dragged = drag.held() !== undefined
      if (node === undefined || el === undefined || dragged) {
        context.options().tooltip?.close()
        return
      }
      tell(node, el)
    }

    // Makes the node hovered, tapped, the side panel's or focused from the
    // keyboard, in that order, the active one.
    const activate = () => {
      const { active: before } = context.store.get()
      const told = telling
      const own = hovered ?? tapped
      const active = own ?? pointed ?? keyed
      telling = own ?? (pointed === null ? keyed : null)
      if (active !== before) {
        context.store.set({ active })
        emphasise()
        context.options().onActive?.(active)
      }
      if (active !== before || telling !== told) show()
    }

    // The node a pointer at (x, y) on the page is on: the topmost dot under
    // it, else the one whose edge is nearest, `within` px.
    const pick = (x: number, y: number, within = PICK_WITHIN) => {
      if (drawn === undefined) return null
      const { zoom } = viewport.get()
      const at = viewport.toCanvas(x, y)
      let on: string | null = null
      let nearest: string | null = null
      let least = within
      const showing = emphasis.shown().revealed
      for (const node of drawn.scene.nodes) {
        // One drawn on demand, while it isn't.
        if (node.dormant && !(showing.get(node.id) ?? 0)) continue
        const place = drawn.places.get(node.id) ?? node
        const away = dotDistance(node, place, at, zoom)
        if (away <= 0) on = node.id
        else if (away <= least) {
          if (away < least || nearest === null) nearest = node.id
          least = away
        }
      }
      return on ?? nearest
    }
    // The topmost dot under the pointer alone, as a press on empty map drags
    // the map, however near a node.
    const under = (x: number, y: number) => pick(x, y, 0)
    // The node a click is on: a screen reader's is on a node, at no point on
    // the page.
    const clicked = (event: MouseEvent) => {
      const on =
        event.detail === 0 && event.target instanceof Element
          ? event.target.closest<SVGElement>("[data-node]")?.dataset["node"]
          : undefined
      return on ?? pick(event.clientX, event.clientY)
    }
    // Whether the last click ended a drag, so the double-click it makes is
    // none.
    let swallowed = false

    // Where the pointer last was, to pick again as the map moves under it; not
    // as a morph's nodes glide, which only pass under it. A node dragged stays
    // the one hovered, whatever it passes.
    let pointer: { readonly x: number; readonly y: number } | undefined
    const hover = () => {
      hovered =
        drag.held() ??
        (pointer === undefined ||
        gesture.moving() ||
        (drawn?.gliding === true && morph.running())
          ? null
          : pick(pointer.x, pointer.y))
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
            // Where a morph or a drag is taking it.
            const at = drag.moved().get(key) ?? drawn?.byId.get(key)
            return at === undefined
              ? el.getBoundingClientRect()
              : { left: at.x, right: at.x, top: at.y, bottom: at.y }
          },
        }),
      }
    )

    // Draws `picture`, from what is shown now: a new layout's nodes glide, its
    // arrivals out of what they hang on, and what it, or a filter,
    // shows or hides fades. The first picture is all arrivals.
    const morphTo = (picture: Picture, map: Element) => {
      const was = drawn
      const { scene, layout } = picture
      const laidOut = was?.layout !== layout
      const before = was
        ? {
            rings: [...was.scene.rings, ...was.leaving.rings],
            nodes: [...was.scene.nodes, ...was.leaving.nodes],
            links: [...was.scene.links, ...was.leaving.links],
          }
        : NOTHING
      // A drag's places lie over either.
      const shown = was ? { places: was.base, presence: was.presence } : UNSHOWN
      const { change, leaving, at } = Effect.runSync(
        morphOf(before, shown, scene, laidOut)
      )
      // A new layout's is a glide's, though nothing of it moves.
      const kind = laidOut || change === "glide" ? "glide" : "fade"
      const large = Effect.runSync(jumps(was?.scene ?? NOTHING, scene, kind))
      const jump = large || change === "none"
      const drawnAt = (done: number) => {
        const { places, presence } = at(done)
        return { base: places, places: drag.over(places), presence }
      }
      const leave = (leavers: Scene, drawnOn: ReadonlyArray<MapParts>) => ({
        leaving: leavers,
        leavingParts: Effect.runSync(putUpLeavers(map, leavers, drawnOn)),
      })
      drawn = {
        ...picture,
        ...drawnAt(jump ? 1 : 0),
        ...leave(
          jump ? NOTHING : leaving,
          was ? [was.parts, was.leavingParts] : []
        ),
        byId: new Map(scene.nodes.map((node) => [node.id, node])),
        gliding: change === "glide",
        // After the leavers are put up: it takes back the spare names lent,
        // which a leaver's name is copied from.
        parts: Effect.runSync(mapParts(map)),
      }
      const step = (done: number) => {
        if (drawn === undefined) return
        drawn = { ...drawn, ...drawnAt(done) }
        if (done === 1) {
          drawn = { ...drawn, ...leave(NOTHING, []) }
          hover()
        }
        Effect.runSync(loop.paint)
      }
      Effect.runSync(morph.start(step, jump))
      if (morph.running()) paint()
      // Fitted at once, as the rest of it: a filter's too, whose fit is the
      // band discs' and so another with every filter. Eased, each of its
      // frames wrote every dot, a filter of 3,000 nodes 61 ms a frame against
      // 43 (`vp run bench:investor-harbor`'s page, unminified).
      if (was !== undefined && large) {
        Effect.runSync(ease.stop)
        Effect.runSync(gesture.shift)
        context.store.set({ viewport: goal.get() })
      }
    }

    // Lets go of what is no longer drawn.
    const letGo = ({ byId }: Drawn) => {
      if (keyed !== null && !byId.has(keyed)) keyed = null
      if (tapped !== null && !byId.has(tapped)) tapped = null
      if (!byId.has(drag.held() ?? "")) drag.drop()
    }

    // The node with the focus. One the browser takes the focus from as it is
    // removed keeps it until the draw that removed it is done.
    let withFocus: string | null = null
    // Keeps the focus on the map as the node with it leaves.
    const keepFocus = ({ byId, scene, parts }: Drawn) => {
      if (withFocus === null || byId.has(withFocus)) return
      withFocus = null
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
        carry()
        hover()
      })
    )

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
          drawn = {
            ...drawn,
            searched: picture.searched,
            selected: picture.selected,
          }
        else morphTo(picture, map)
        if (drawn === undefined) return
        letGo(drawn)
        keepFocus(drawn)
        hover()
        emphasise()
        // The same node's text may be another's by now: a refocus's holder is
        // the focus.
        const node = drawn.byId.get(active ?? "")
        const el = node && drawn.parts.nodes.get(node.id)
        if (
          el &&
          node.id === telling &&
          node.text !== told &&
          context.options().tooltip?.isOpen()
        )
          tell(node, el)
      },
      focus(id: string, event: Event) {
        withFocus = id
        const node = drawn?.byId.get(id)
        if (node === undefined || !isFocusFromKeyboard()) return
        // Where a morph or a drag is taking it, as `goal` is where the viewport
        // goes.
        reveal({ ...node, ...drag.moved().get(id) }, event)
        // A mouse left resting on the map doesn't outrank the keyboard.
        pointer = undefined
        hovered = null
        tapped = null
        pointed = null
        keyed = id
        activate()
      },
      blur() {
        // Once an arrow key's focus of the next node, which follows at once, is
        // done: at rest in between, a hub's every node was painted twice a key.
        queueMicrotask(() => {
          const on = document.activeElement
          if (!on || on !== drawn?.parts.nodes.get(withFocus ?? ""))
            withFocus = null
          // A window left keeps its node the document's active element.
          if (keyed !== withFocus || !document.hasFocus()) keyed = null
          activate()
        })
      },
      // The side panel's node, none once its row is left.
      point(id: string | null) {
        pointed = id
        if (id !== null) {
          // As the keyboard's, over a mouse left resting on the map.
          pointer = undefined
          hovered = null
          tapped = null
        }
        activate()
      },
      press(id: string, event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey) return false
        if (event.key !== "Enter" && event.key !== " ") return false
        event.preventDefault()
        if (!event.repeat) context.options().onSelect?.(id)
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
        Effect.runSync(gesture.shift)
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
        gesture.pointerdown(event)
        // A second finger makes a pinch of a node's drag.
        hover()
      },
      pointermove(event: PointerEvent) {
        if (gesture.pointermove(event)) hover()
      },
      pointerend(event: PointerEvent) {
        if (!gesture.pointerend(event)) return
        hover()
        // Closed by the press, though its node stayed the active one.
        show()
      },
      pointerleave() {
        gesture.pointerleave()
        pointer = undefined
        hover()
      },
      // Selects the node clicked, or none on empty map; a finger's tap shows
      // its node's tooltip too, which no hover does.
      click(event: MouseEvent) {
        swallowed = gesture.click(event)
        if (swallowed || drawn === undefined) return
        const id = clicked(event)
        context.options().onSelect?.(id)
        if (id === null || event.detail === 0 || !touched) return
        // The press closed the tooltip, though its node may have stayed the
        // active one.
        tapped = id
        activate()
        show()
      },
      // Refocuses on the node double-clicked, unless its second click ended
      // a drag.
      dblclick(event: MouseEvent) {
        if (swallowed || drawn === undefined) return
        const id = clicked(event)
        if (id !== null) context.options().onRefocus?.(id)
      },
    }
  },
  slots: (slot) => ({
    root: slot({
      on: {
        pointerdown: (event, { api }) => api.pointerdown(event),
        pointerup: (event, { api }) => api.pointerend(event),
        pointercancel: (event, { api }) => api.pointerend(event),
        // A node's drag holds the frame's capture, not one a finger's press
        // gave what it was on.
        lostpointercapture: (event, { api }) => {
          if (event.target === event.currentTarget) api.pointerend(event)
        },
        pointerleave: (_event, { api }) => api.pointerleave(),
        keydown: (event, { api }) => api.keydown(event),
        dblclick: (event, { api }) => api.dblclick(event),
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
    node: slot<{ value: string; focus: boolean; opens: boolean }>({
      props: { value: "string", focus: "boolean", opens: "boolean" },
      // One that opens nothing still takes the focus, for its tooltip.
      role: (_state, { props }) => (props.opens ? "button" : "img"),
      roles: ["button", "img"],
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
