// Market Ocean Bubbles' map (spec apinrdw/kumora#780): the canvas painted each
// frame, and over it a link per bubble and a button per sector label, which the
// pointer goes through. They are one tab stop, named and placed only as a
// recompute comes; a frame writes nothing but the canvas, and not that while it
// is off the screen. Some time after the last change the map rests: no frame moves
// it until the next, and one paints it only to mark a bubble or a label. Under
// reduced motion a recompute draws a settled layout, no frame moves it but a drag,
// and it rests from the frame after.
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
import {
  createFocusRecovery,
  createRovingFocus,
  definePrimitive,
  live,
  selects,
  spatialMove,
} from "@ui-sdk/core"
import type { TooltipController } from "@ui-sdk/core/tooltip"
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { BubbleFigures } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"

import { DEFAULT_VIEW } from "@/lib/market-bubbles-search"

import { labelUnder, type LabelBox, type SectorLabel } from "./bubble-labels"
import { makeBubblePainter } from "./bubble-painter"
import {
  liftedCircle,
  makeBubblePhysics,
  type Body,
  type BubbleTarget,
  type Point,
  type Room,
} from "./bubble-physics"
import { makeBubblePointer } from "./bubble-pointer"
import { searchMatch, type SearchMatch } from "./bubble-search"
import { bubbleName } from "./bubble-tip"
import { tipPlace } from "./tip-place"

type MapOptions = {
  // The search, as a code would contain it; "" for none.
  query?: string
  // The code whose bubble is marked, if any.
  selected?: StockCode | undefined
  // The bubbles' one tooltip.
  tooltip?: TooltipController<BubbleFigures>
  // Its element, while there is one.
  tip?: { readonly current: HTMLElement | null }
  onPick?: (code: StockCode) => void
  onPickSector?: (sector: SectorName) => void
}

type MapState = {
  // The node with the tab stop.
  focused: string | null
  // The bubble hovered or tapped, else the one focused: it grows and shows its
  // tooltip.
  active: StockCode | null
  cursor: "default" | "pointer" | "grabbing"
}

// A recompute: the bubbles, and the sectors' labels.
interface Picture {
  readonly targets: ReadonlyArray<BubbleTarget>
  readonly labels: ReadonlyMap<SectorName, SectorLabel>
  readonly view: BubbleView
}

type NodeProps =
  | { readonly kind: "bubble"; readonly value: StockCode }
  | { readonly kind: "label"; readonly value: SectorName }

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"
// How far off the screen, in px, the canvas is still painted, so that a scroll
// brings a picture of now.
const NEAR = 200
// The frames made after the last change, ten seconds of them at 60 a second: the
// bubbles are where they go by then, and some would tremble there for ever.
// Decision: the bubble map comes to rest when nothing changes
// (apps/dashboard/docs/adr/0207-the-bubble-map-comes-to-rest-when-nothing-changes.md)
const FRAMES_TO_REST = 600
const NO_SIZE: Room = { width: 0, height: 0 }
const NOTHING: Picture = { targets: [], labels: new Map(), view: DEFAULT_VIEW }

// Says whether what it is given differs from what it was given last.
const makeWatch = () => {
  let last: ReadonlyArray<unknown> = []
  return (now: ReadonlyArray<unknown>) => {
    const same = now.every((one, at) => one === last[at])
    last = now
    return !same
  }
}

// Places a bubble's link (bubble-nodes.tsx), as a shape's corners.
const placeLink = (link: Element, { x, y, targetR: r }: Body) =>
  Effect.sync(() =>
    link
      .querySelector("polyline")
      ?.setAttribute(
        "points",
        [x - r, y - r, x + r, y + r].map(Math.round).join(" ")
      )
  )

const isNear = (surface: HTMLElement) =>
  Effect.sync(() => {
    const { top, bottom } = surface.getBoundingClientRect()
    return bottom > -NEAR && top < window.innerHeight + NEAR
  })

const middleOf = ({ left, top, right, bottom }: LabelBox) =>
  Effect.sync((): Point => ({ x: (left + right) / 2, y: (top + bottom) / 2 }))

const placeLabel = (
  button: HTMLElement,
  { left, top, right, bottom }: LabelBox
) =>
  Effect.sync(() => {
    button.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`
  })

// Names a bubble's link by its code and figures.
const nameLink = Effect.fnUntraced(function* (
  link: Element,
  figures: BubbleFigures,
  view: BubbleView
) {
  const text = link.querySelector("title")?.firstChild
  if (text) text.nodeValue = yield* bubbleName(figures, view)
})

// Whether two recomputes draw the same map, as those of a market in which nothing
// trades do.
const drawAlike = (a: Picture, b: Picture) =>
  Effect.sync(
    () =>
      a.view.size === b.view.size &&
      a.targets.length === b.targets.length &&
      a.labels.size === b.labels.size &&
      a.targets.every((one, at) => {
        const other = b.targets[at]!
        return (
          one.code === other.code &&
          one.sector === other.sector &&
          one.tone === other.tone &&
          one.figures.size === other.figures.size &&
          one.labels.metric === other.labels.metric &&
          one.labels.size === other.labels.size
        )
      }) &&
      [...a.labels].every(([sector, one]) => {
        const other = b.labels.get(sector)
        return one.figures === other?.figures && one.sign === other.sign
      })
  )

// The largest and the smallest of the bubbles.
const extremes = (targets: ReadonlyArray<BubbleTarget>) =>
  Effect.sync(() => {
    let [largest, smallest] = [targets[0], targets[0]]
    for (const target of targets) {
      if (target.figures.size > (largest?.figures.size ?? 0)) largest = target
      if (target.figures.size < (smallest?.figures.size ?? 0)) smallest = target
    }
    return { largest: largest?.code, smallest: smallest?.code }
  })

// The largest bubble the search rings.
const largestMatch = Effect.fnUntraced(function* (
  targets: ReadonlyArray<BubbleTarget>,
  query: string
) {
  const matches = yield* searchMatch(query)
  let largest: BubbleTarget | undefined
  for (const target of targets)
    if (
      matches?.(target.code) &&
      target.figures.size > (largest?.figures.size ?? -Infinity)
    )
      largest = target
  return largest
})

// How many bubbles the search rings, for the e2e: no node says it.
const expose = (
  surface: HTMLElement,
  bodies: ReadonlyArray<Body>,
  matches: SearchMatch
) =>
  Effect.sync(() => {
    surface.dataset["matches"] = String(
      bodies.filter((body) => !body.leaving && matches?.(body.code)).length
    )
  })

export const bubbleMap = definePrimitive({
  name: "market-bubbles",
  options: {
    query: "string",
    selected: "value",
    tooltip: "value",
    tip: "value",
    onPick: "callback",
    onPickSector: "callback",
  },
  live: ["active", "cursor"],
  state: (_options: MapOptions): MapState => ({
    focused: null,
    active: null,
    cursor: "default",
  }),
  api: (context) => {
    const physics = Effect.runSync(makeBubblePhysics)
    const bodies: ReadonlyMap<string, Body> = physics.bodies
    let room = NO_SIZE
    let picture = NOTHING
    // The first of the recomputes that draw the map as `picture` does.
    let drawn = NOTHING
    // How many drags have let a bubble go.
    let releases = 0
    let ends = Effect.runSync(extremes([]))
    // Where the last frame put the sector labels.
    let boxes: ReadonlyArray<LabelBox> = []
    const nodes = new Map<string, HTMLElement>()
    // The node with the focus.
    let withFocus: string | null = null
    // The node whose next focus no key moves: the one it is handed on to, or
    // that the window gets it back on.
    let unmoved: HTMLElement | null = null
    // Makes a frame now, on the canvas there is; `shown` paints it wherever the
    // canvas is.
    let drawNow: ((shown?: boolean) => void) | undefined
    let reducedMotion = () => false
    // Where the bubbles and labels the last recompute dropped were drawn:
    // settling deletes them before the focus is handed on.
    const dropped = new Map<string, Point>()

    // A bubble on the map, but not one on its way out.
    const staying = (key: string | null | undefined) => {
      const body = bodies.get(key ?? "")
      return body?.leaving === false ? body : undefined
    }
    const boxOf = (key: string) => boxes.find(({ sector }) => sector === key)
    // Where a node was last drawn, if it was.
    const centreOf = (key: string): Point | undefined => {
      const at = bodies.get(key) ?? dropped.get(key)
      if (at !== undefined) return at
      const label = boxOf(key)
      return label && Effect.runSync(middleOf(label))
    }

    // Writes where each node is, for a screen reader's outline of it.
    const place = () => {
      for (const body of bodies.values()) {
        const link = nodes.get(body.code)
        if (link) Effect.runSync(placeLink(link, body))
      }
      for (const label of boxes) {
        const button = nodes.get(label.sector)
        if (button) Effect.runSync(placeLabel(button, label))
      }
    }
    const name = () => {
      for (const { code, figures } of picture.targets) {
        const link = nodes.get(code)
        if (link) Effect.runSync(nameLink(link, figures, picture.view))
      }
    }

    const retarget = () => {
      if (
        !Effect.runSync(
          physics.retarget(picture.targets, room, picture.view.size)
        )
      )
        return
      dropped.clear()
      for (const { code, leaving, x, y } of bodies.values())
        if (leaving) dropped.set(code, { x, y })
      for (const label of boxes)
        if (!picture.labels.has(label.sector))
          dropped.set(label.sector, Effect.runSync(middleOf(label)))
      // Settled before the nodes are placed, so they are exact.
      // Decision: under reduced motion the map draws a settled layout
      // (apps/dashboard/docs/adr/0146-under-reduced-motion-the-bubble-map-draws-a-settled-layout.md)
      if (reducedMotion()) drawNow?.()
      place()
      roving.check()
    }

    const showTooltip = (body: Body) => {
      // Read each frame it is open: where it shows beside the bubble's grown
      // circle then.
      // Decision: the bubble map places its tooltip itself
      // (apps/dashboard/docs/adr/0147-the-bubble-map-places-its-tooltip-itself.md)
      const anchor = {
        getBoundingClientRect: () => {
          const { x, y, r } = Effect.runSync(liftedCircle(body, room))
          const on = context.element("surface")?.getBoundingClientRect()
          const tip = context.options().tip?.current
          const screen = window.visualViewport
          const root = document.documentElement
          const at = Effect.runSync(
            tipPlace(
              { x: (on?.left ?? 0) + x, y: (on?.top ?? 0) + y, r },
              { width: tip?.offsetWidth ?? 0, height: tip?.offsetHeight ?? 0 },
              {
                x: screen?.offsetLeft ?? 0,
                y: screen?.offsetTop ?? 0,
                width: screen?.width ?? root.clientWidth,
                height: screen?.height ?? root.clientHeight,
              }
            )
          )
          return { ...at, width: 0, height: 0 }
        },
      }
      void context.options().tooltip?.open({ payload: body.figures, anchor })
    }

    // Takes up which bubble is active, and shows its tooltip.
    const activate = () => {
      const { active: before } = context.store.get()
      const body =
        pointer.held() === undefined
          ? (staying(pointer.pointed()) ?? staying(withFocus))
          : undefined
      const active = body?.code ?? null
      context.store.set({ active, cursor: pointer.cursor() })
      if (active === before) return
      if (body === undefined) context.options().tooltip?.close()
      else showTooltip(body)
    }

    const open = (code: StockCode, newTab: boolean) => {
      if (!newTab) return context.options().onPick?.(code)
      const href = nodes.get(code)?.getAttribute("href")
      if (href) window.open(href, "_blank", "noopener")
    }

    const pointer = Effect.runSync(
      makeBubblePointer({
        surface: () => context.element("surface"),
        bodies: physics.bodies,
        room: () => room,
        active: () => staying(context.store.get().active),
        labelAt: (x, y) => Effect.runSync(labelUnder(boxes, x, y)),
        changed: activate,
        dropped: (code, drag) => {
          releases++
          Effect.runSync(physics.release(code, drag))
        },
        pick: open,
        pickSector: (sector) => context.options().onPickSector?.(sector),
      })
    )
    context.onDestroy(() => Effect.runSync(pointer.stop))

    const arrows = spatialMove({
      rect: (_el, key) => {
        const { x, y } = centreOf(key) ?? { x: 0, y: 0 }
        return { left: x, right: x, top: y, bottom: y }
      },
    })
    const roving = createRovingFocus<MapState, NodeProps>(context, {
      slot: "node",
      key: "focused",
      preferred: ({ key }) => key === ends.largest,
      move: (event, given) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return undefined
        if (event.key === "Home") return ends.largest
        if (event.key === "End") return ends.smallest
        const items = given.items.filter(({ key }) => centreOf(key))
        return arrows(event, { ...given, items })
      },
    })

    // A bubble that leaves hands the focus to what is nearest to where it was
    // drawn: its own new link, when it only changed sector.
    const recovery = createFocusRecovery({
      fallback: ({ key }) => {
        const from = centreOf(key) ?? { x: 0, y: 0 }
        let nearest: HTMLElement | undefined
        let least = Infinity
        for (const [other, el] of nodes) {
          const at = centreOf(other)
          const distance = at
            ? Math.hypot(at.x - from.x, at.y - from.y)
            : Infinity
          if (nearest !== undefined && distance >= least) continue
          nearest = el
          least = distance
        }
        unmoved = nearest ?? null
        return nearest ?? context.element("root")
      },
    })

    // The bubble or label the focus rings.
    const focusRing = () => {
      const body = staying(withFocus)
      if (body !== undefined)
        return body.code === context.store.get().active ? undefined : body
      return withFocus === null ? undefined : boxOf(withFocus)
    }

    return {
      roving,
      pointer,
      // Takes up a recompute as rendered.
      draw(next: Picture) {
        picture = next
        if (!Effect.runSync(drawAlike(drawn, next))) drawn = next
        ends = Effect.runSync(extremes(next.targets))
        name()
        retarget()
        const before = context.store.get().active
        activate()
        const body = staying(context.store.get().active)
        // The tooltip's figures are its bubble's latest.
        if (
          body !== undefined &&
          body.code === before &&
          context.options().tooltip?.isOpen()
        )
          showTooltip(body)
      },
      // The link of the largest bubble the search rings.
      match() {
        const { query = "" } = context.options()
        const found = Effect.runSync(largestMatch(picture.targets, query))
        return found && nodes.get(found.code)
      },
      // The canvas, painted as the map is now, off the screen too.
      painted() {
        drawNow?.(true)
        const surface = context.element("surface")
        return surface instanceof HTMLCanvasElement ? surface : undefined
      },
      // Paints `surface` as frames need it, until the returned cleanup.
      run(surface: HTMLElement) {
        if (!(surface instanceof HTMLCanvasElement)) return undefined
        const context2d = surface.getContext("2d")
        if (context2d === null) return undefined
        const painter = Effect.runSync(makeBubblePainter(surface, context2d))
        const motion = window.matchMedia(REDUCED_MOTION)
        reducedMotion = () => motion.matches
        const resize = () => {
          room = { width: surface.clientWidth, height: surface.clientHeight }
          Effect.runSync(painter.resize(room))
          retarget()
          // A resize clears the canvas, and is told after the frame's own paint.
          makeFrame()
        }
        let tick = 0
        // Whether the last frame was a settled layout's, and the bubble it held:
        // a change moves bubbles with no recompute to place them.
        let wasReduced = false
        let wasHeld: StockCode | undefined
        // Whether the canvas is near the screen, as the observer last told. It
        // tells of a jump only once the frame that made it has shown, so a canvas
        // it left off the screen is looked for each frame.
        let near = true
        const isSeen = () => near || Effect.runSync(isNear(surface))
        // All that a frame shows but the bubbles' own motion is given to one of
        // these. A change of what `marks` watches is only painted on a map at
        // rest: it moves no bubble. Any other change moves the map.
        const changes = makeWatch()
        const marks = makeWatch()
        // The frames since the last change, and whether they are enough to rest.
        // A sector on its way isn't left there: the next change would send it on.
        let quiet = 0
        const rests = (changed: boolean, marked: boolean, still: boolean) => {
          const enough = still ? 1 : FRAMES_TO_REST
          const news =
            changed ||
            (marked && (still || quiet < enough)) ||
            (!still && physics.adrift())
          quiet = news ? 0 : quiet + 1
          return quiet >= enough
        }
        // The bubbles as the next frame shows them, if it shows anything new or is
        // `asked` for.
        const advance = (
          touch: Parameters<typeof physics.step>[1],
          resting: boolean,
          still: boolean,
          asked: boolean
        ) => {
          if (resting && !asked && (still || !physics.growing(touch.hovered)))
            return undefined
          if (still) return Effect.runSync(physics.rest(room, touch))
          return Effect.runSync(
            resting
              ? physics.mark(room, touch.hovered)
              : physics.step(room, touch)
          )
        }
        const makeFrame = (shown = false) => {
          const { active } = context.store.get()
          const { query = "", selected } = context.options()
          const reduced = reducedMotion()
          const held = pointer.held()
          const seen = shown || isSeen()
          const changed = changes([
            drawn,
            room,
            held?.code,
            held?.x,
            held?.y,
            releases,
            reduced,
            seen,
            window.devicePixelRatio,
          ])
          // An arrival too: a hovered bubble's logo comes once it has grown.
          const marked = marks([
            active,
            withFocus,
            query,
            selected,
            painter.arrivals(),
          ])
          const stepped = advance(
            { hovered: active ?? undefined, held },
            rests(changed, marked, reduced),
            reduced,
            shown || marked
          )
          if (stepped === undefined) return
          stepped.sort((a, b) => a.r - b.r)
          const matches = Effect.runSync(searchMatch(query))
          const { labels } = picture
          boxes = Effect.runSync(painter.place(stepped, labels))
          if (seen)
            Effect.runSync(
              painter.paint({
                bodies: stepped,
                labels,
                boxes,
                active: active ?? undefined,
                focusRing: focusRing(),
                matches,
                selected,
              })
            )
          if (reduced || marked || tick++ % 10 === 0)
            Effect.runSync(expose(surface, stepped, matches))
          if (reduced && (!wasReduced || held?.code !== wasHeld)) place()
          wasReduced = reduced
          wasHeld = held?.code
        }
        drawNow = makeFrame
        resize()
        const observer = new ResizeObserver(resize)
        observer.observe(surface)
        const watcher = new IntersectionObserver(
          (entries) => {
            near = entries.at(-1)?.isIntersecting ?? true
          },
          { rootMargin: `${NEAR}px` }
        )
        watcher.observe(surface)
        let frame = 0
        const loop = () => {
          frame = requestAnimationFrame(loop)
          makeFrame()
        }
        frame = requestAnimationFrame(loop)
        return () => {
          cancelAnimationFrame(frame)
          observer.disconnect()
          watcher.disconnect()
          Effect.runSync(painter.dispose)
          drawNow = undefined
        }
      },
      bindNode(el: HTMLElement, key: string) {
        nodes.set(key, el)
        return () => {
          if (nodes.get(key) === el) nodes.delete(key)
        }
      },
      recovery,
      focus(key: string, el: HTMLElement) {
        withFocus = key
        // A mouse left resting on the map doesn't outrank the keyboard.
        if (el !== unmoved) Effect.runSync(pointer.letGo)
        unmoved = null
        activate()
      },
      blur(key: string, el: HTMLElement) {
        // Still the page's focus: the window's own blur.
        unmoved = document.activeElement === el ? el : null
        if (withFocus !== key) return
        withFocus = null
        activate()
      },
      // A node clicked, as Enter does: a press of the pointer is the canvas's.
      press(node: NodeProps, event: MouseEvent) {
        if (node.kind === "label") {
          context.options().onPickSector?.(node.value)
          return
        }
        // The link's own, as in a new tab.
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return
        event.preventDefault()
        open(node.value, false)
      },
      // Whether the tooltip may close itself: not by a press on the map, whose
      // active bubble it follows. A press elsewhere lets the bubble go.
      dismisses(reason: string, target: EventTarget | null | undefined) {
        if (reason === "imperative" || reason === "escape-key") return true
        const root = context.element("root")
        if (target instanceof Node && root?.contains(target)) return false
        queueMicrotask(() => {
          Effect.runSync(pointer.letGo)
          activate()
        })
        return true
      },
    }
  },
  slots: (slot) => ({
    root: slot({
      role: "group",
      // For the focus of a map whose last bubble left.
      attrs: () => ({ tabindex: "-1" }),
    }),
    surface: slot({
      attrs: () => ({ "aria-hidden": "true" }),
      live: live(({ cursor }) => ({ style: `cursor:${cursor}` })),
      on: {
        pointerdown: (event, { api, el }) => {
          if (el) api.pointer.pointerdown(event, el)
        },
        pointermove: (event, { api }) => api.pointer.pointermove(event),
        pointerleave: (event, { api }) => api.pointer.pointerleave(event),
        mousedown: (event, { api }) => api.pointer.mousedown(event),
        auxclick: (event, { api }) => api.pointer.auxclick(event),
      },
      bind: (el, { api }) => api.run(el),
    }),
    // A native link, in SVG, or button. `place` and `name` write the rest of it.
    node: slot<NodeProps>({
      props: { kind: "string", value: "string" },
      bind: (el, part) => {
        const unbind = [
          part.api.bindNode(el, part.key),
          part.api.roving.bind(el, part),
          part.api.recovery.bind(el, part),
        ]
        return () => {
          for (const each of unbind) each()
        }
      },
      selects: selects({ focused: ({ key }) => [key, null] }),
      attrs: (state, part) => ({
        "data-node": part.key,
        tabindex: part.api.roving.tabIndex(state, part),
      }),
      on: {
        focus: (_event, { api, el, key }) => {
          if (el) api.focus(key, el)
        },
        blur: (_event, { api, el, key }) => {
          if (el) api.blur(key, el)
        },
        click: (event, { api, props }) => api.press(props, event),
        keydown: (event, { el, api }) => {
          if (el) api.roving.keydown(event, el)
        },
      },
    }),
  }),
})
