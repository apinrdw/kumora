// Writes a frame of Investor Harbor to the SVG `map-drawing.tsx` renders: what
// a zoom, a tween or the active node moves, and the lines of a name lent to a
// node. React renders none of these attributes, nor a spare name's text
// again, so it never undoes a frame.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { Effect } from "effect"

import {
  type Emphasis,
  linkOpacity,
  linkRaise,
  labelFactor,
  nodeRaise,
  LOWERED,
  loweredBy,
  shownBy,
} from "./map-emphasis"
import {
  codePrinted,
  dotRadius,
  labelOpacity,
  labelScale,
  linkWidth,
  type Scene,
  type SceneNode,
  type SceneRing,
} from "./map-scene"
import { pointsOf } from "./map-shape"

// The radius a dot is rendered at, in its own units, which its
// viewBox scales to the dot's.
export const DOT = 16

// A point in layout units.
export interface Place {
  readonly x: number
  readonly y: number
}

// What a frame shows of a scene.
export interface Frame {
  readonly zoom: number
  // Where each node and ring is drawn, by id.
  readonly places: ReadonlyMap<string, Place>
  // How far each of them and each link still fading is in, as a morph has it
  // (map-morph.ts).
  readonly presence: ReadonlyMap<string, number>
  readonly emphasis: Emphasis
}

// What a frame writes to, by the attribute that names it: a node's is its
// slot's, the rest `map-drawing.tsx`'s. A dot is in an SVG of its own.
export interface MapParts {
  // A ring's circle, and its label.
  readonly circles: ReadonlyMap<string, SVGElement>
  readonly captions: ReadonlyMap<string, SVGElement>
  readonly nodes: ReadonlyMap<string, SVGElement>
  readonly codes: ReadonlyMap<string, SVGElement>
  // A shared satellite's count, and a holder move's mark; none of a node
  // leaving.
  readonly shares?: ReadonlyMap<string, SVGElement>
  readonly moves?: ReadonlyMap<string, SVGElement>
  // The name of each node named at rest; and the spare names, those lent to
  // a node while its name shows, by node, and the rest (`lend`). What leaves
  // has neither.
  readonly labels: ReadonlyMap<string, SVGElement>
  readonly lent?: Map<string, SVGElement>
  readonly spares?: Array<SVGElement>
  readonly links: ReadonlyMap<string, SVGElement>
  // The one round the active node, and the one round the selected node.
  readonly ring: SVGElement | null
  readonly selection?: SVGElement | null
}

// The sides a dot's SVG is rendered with, in the world's units.
export const PLACED = 100
// How far a code's baseline is under its dot's centre, in px.
const CODE_DROP = 3.5
// The gap between a dot and its label's middle, at a label scale of 1, and its
// ring, in px.
const LABEL_GAP = 12
const RING_GAP = 3
const SELECTION_GAP = 7
// How far up and right of a dot's centre a shared satellite's count is, and
// a move's mark, by its radius, and the mark's further gap in px.
const SHARE_AT = 0.95
const MARK_AT = 0.78
const MARK_GAP = 3

// The elements of `map` that carry `data-<key>`, by its value.
const byKey = (map: Element, key: string) =>
  Effect.sync(
    () =>
      new Map(
        Array.from(
          map.querySelectorAll<SVGElement>(`[data-${key}]`),
          (el): [string, SVGElement] => [el.dataset[key] ?? "", el]
        )
      )
  )

// Every spare name of `map`, each taken back from the node it was lent to
// and hidden: a new picture lends them anew, whatever its nodes are named.
const sparesOf = (map: Element) =>
  Effect.sync(() =>
    Array.from(map.querySelectorAll<SVGElement>("[data-spare]"), (spare) => {
      spare.removeAttribute("data-label")
      spare.setAttribute("display", "none")
      return spare
    })
  )

export const mapParts = Effect.fnUntraced(function* (map: Element) {
  // Before the labels are read: a spare lent carries its node's.
  const spares = yield* sparesOf(map)
  return {
    circles: yield* byKey(map, "circle"),
    captions: yield* byKey(map, "caption"),
    nodes: yield* byKey(map, "node"),
    codes: yield* byKey(map, "code"),
    shares: yield* byKey(map, "share"),
    moves: yield* byKey(map, "move"),
    labels: yield* byKey(map, "label"),
    lent: new Map(),
    spares,
    links: yield* byKey(map, "link"),
    ring: map.querySelector<SVGElement>("[data-ring]"),
    selection: map.querySelector<SVGElement>("[data-selection]"),
  } satisfies MapParts as MapParts
})

// The helpers below are plain functions: a frame of `paintNodes` and
// `paintLinks` calls them for each element, 3,000 nodes and links in 1.0 ms a
// frame against 5.9 with an Effect each (Node, elements stubbed).

// One the same as the last is left out: a browser would style its element
// again for it, at about 10 microseconds each under the app's styles. A hover
// from one of 1,000 nodes to another took 67 ms a frame, and takes 17. On to
// the map or off it, it lowers every node all the same, at 46.
const write = (
  el: Element | null | undefined,
  name: string,
  value: string | null
) => {
  if (!el || el.getAttribute(name) === value) return
  if (value === null) el.removeAttribute(name)
  else el.setAttribute(name, value)
}

const writeOpacity = (el: SVGElement | null | undefined, opacity: number) => {
  write(el, "opacity", opacity === 1 ? null : `${opacity}`)
}

// How far it is lowered, in %; none of 0, as most are.
const lowerBy = (el: SVGElement | undefined, by: number) => {
  const value = by === 0 ? "" : `${by}%`
  if (el && el.style.getPropertyValue(LOWERED) !== value)
    el.style.setProperty(LOWERED, value)
}

// Places a dot of `radius` px at `at`, whatever the world's zoom, in an SVG of
// its own. A `viewBox` is no CSS property, as a `transform` and an `r` are: a
// browser matches every style rule of the app again for an element whose
// `transform` changes, 19 ms a frame for 1,000 nodes against under 1. An Off
// list dot's outline is dashed by its own length, so its size is written all
// the same (map-drawing.tsx): a circle's `r`, or a polygon's `points`, which
// is no CSS property.
const placeDot = (
  el: Element | null | undefined,
  { look, shape }: Pick<SceneNode, "look" | "shape">,
  at: Place,
  radius: number,
  zoom: number
) => {
  const own = look === "off list"
  const outline = own ? el?.firstElementChild : null
  if (shape === "circle") write(outline, "r", `${radius}`)
  else if (own) write(outline, "points", pointsOf(shape, radius))
  const scale = own ? zoom : (zoom * DOT) / radius
  const size = PLACED * scale
  write(el, "viewBox", `${-at.x * scale} ${-at.y * scale} ${size} ${size}`)
}

// Places what an SVG of its own draws round its (0, 0) at `at` in px, by its
// `viewBox`, as `placeDot` does a dot, `scale` times its size: a ring's name,
// a move's mark, a node's label, which grows with the zoom (`labelScale`).
// A CSS variable or a `font-size` written instead has the browser style every
// name again.
const placeText = (el: Element | null | undefined, at: Place, scale = 1) => {
  const size = PLACED / scale
  write(el, "viewBox", `${-at.x / scale} ${-at.y / scale} ${size} ${size}`)
}

// A line of a spare name: its text node's, which React rendered, or none of
// it.
const writeLine = (tspan: Element | undefined, line: string | undefined) => {
  write(tspan, "display", line === undefined ? "none" : null)
  const text = tspan?.firstChild
  if (text && line !== undefined && text.nodeValue !== line)
    text.nodeValue = line
}

// Lends `node` a spare name, its lines and stake written into it, if one is
// left: the active node's, the searched one's and the satellites' named round
// the node selected are few at once (map-drawing.tsx renders `SPARES`). Only
// its text and attributes are written. An element drawn in the map, or a text
// node put in place of another, had a browser style every element of the map
// again: 119 ms for one name of a 3,000-node map, against 0.2 ms (a trace of
// `vp run bench:investor-harbor`'s page). It took one rule of ui-sdk's web.css,
// `[data-slot="command"] :has(> svg):has([data-slot="command-input"])`, which
// the repo patches (docs/adr/0029). The spare names keep a name that cheap
// without the patch.
const lend = (
  parts: MapParts,
  node: Pick<SceneNode, "id" | "lines" | "stake">
) => {
  const spare = parts.spares?.pop()
  if (spare === undefined) return undefined
  const [first, second, under] = spare.querySelectorAll("tspan")
  writeLine(first, node.lines[0])
  writeLine(second, node.lines[1])
  writeLine(under, node.stake)
  spare.setAttribute("data-label", node.id)
  parts.lent?.set(node.id, spare)
  return spare
}

// Takes back the spare name lent to the node of `id`, hidden.
const takeBack = (parts: MapParts, id: string) => {
  const spare = parts.lent?.get(id)
  if (spare === undefined) return
  spare.removeAttribute("data-label")
  write(spare, "display", "none")
  parts.lent?.delete(id)
  parts.spares?.push(spare)
}

const CENTRE: Place = { x: 0, y: 0 }

// Each of `rings`: its circle, round its hub where it is an orbit, and its
// name's pill on its top, in the gap the layout leaves there.
export const paintRings = (
  parts: MapParts,
  rings: ReadonlyArray<SceneRing>,
  frame: Frame
) =>
  Effect.sync(() => {
    const { zoom, places } = frame
    for (const ring of rings) {
      const { y } = places.get(ring.id) ?? ring
      const presence = frame.presence.get(ring.id) ?? 1
      const circle = parts.circles.get(ring.id)
      const centre =
        ring.around === undefined ? CENTRE : (places.get(ring.around) ?? CENTRE)
      write(circle, "cx", `${centre.x}`)
      write(circle, "cy", `${centre.y}`)
      write(circle, "r", `${Math.max(0, -y)}`)
      writeOpacity(circle, presence)
      const caption = parts.captions.get(ring.id)
      placeText(caption, { x: 0, y: y * zoom })
      writeOpacity(caption, presence)
    }
  })

// What is drawn at the top right of the dot of `id` at `centre` in px: a
// shared satellite's count, and a holder move's mark, whatever its size.
const paintCorner = (
  parts: MapParts,
  id: string,
  centre: Place,
  radius: number,
  presence: number,
  weight: number
) => {
  const share = parts.shares?.get(id)
  write(share, "x", `${centre.x + radius * SHARE_AT}`)
  write(share, "y", `${centre.y - radius * SHARE_AT}`)
  writeOpacity(share, presence)
  const mark = parts.moves?.get(id)
  if (mark === undefined) return
  const by = radius * MARK_AT + MARK_GAP
  placeText(mark, { x: centre.x + by, y: centre.y - by })
  writeOpacity(mark, presence * labelFactor(weight))
}

// A node's name at `at` in px, `scale` times its size and as far in as
// `opacity`; hidden with none. Its own where it is named at rest, else a spare
// lent to it for as long as it shows.
const paintLabel = (
  parts: MapParts,
  node: Pick<SceneNode, "id" | "lines" | "stake">,
  at: Place,
  scale: number,
  opacity: number | undefined
) => {
  const own = parts.labels.get(node.id)
  if (opacity === undefined) {
    if (own === undefined) takeBack(parts, node.id)
    else write(own, "display", "none")
    return
  }
  const label = own ?? parts.lent?.get(node.id) ?? lend(parts, node)
  if (label === undefined) return
  write(label, "display", null)
  placeText(label.firstElementChild, at, scale)
  writeOpacity(label, opacity)
}

// Each of `nodes`: its dot, its code and its label. A dot is scaled back from
// the world's zoom, and a text is in a layer that isn't zoomed, so both keep
// their sizes on screen.
export const paintNodes = (
  parts: MapParts,
  nodes: Iterable<SceneNode>,
  frame: Frame
) =>
  Effect.sync(() => {
    const { zoom, emphasis } = frame
    const scale = labelScale(zoom)
    for (const node of nodes) {
      const at = frame.places.get(node.id) ?? node
      const weight = emphasis.nodes.get(node.id) ?? 0
      const radius = dotRadius(node, zoom) + nodeRaise(weight)
      const revealed = emphasis.revealed.get(node.id) ?? 0
      const presence =
        (frame.presence.get(node.id) ?? 1) * shownBy(node, revealed)
      const group = parts.nodes.get(node.id)
      placeDot(group?.firstElementChild, node, at, radius, zoom)
      writeOpacity(group, presence)
      lowerBy(group, loweredBy(weight))
      const code = parts.codes.get(node.id)
      writeOpacity(code, presence)
      if (codePrinted(node, zoom)) {
        write(code, "display", null)
        write(code, "x", `${at.x * zoom}`)
        write(code, "y", `${at.y * zoom + CODE_DROP}`)
        lowerBy(code, loweredBy(weight))
      } else write(code, "display", "none")
      const centre = { x: at.x * zoom, y: at.y * zoom }
      paintCorner(parts, node.id, centre, radius, presence, weight)
      const shown = labelOpacity(node, zoom, {
        active: emphasis.active.get(node.id) ?? 0,
        searched: emphasis.searched.get(node.id) ?? 0,
        named: emphasis.named.get(node.id) ?? 0,
      })
      paintLabel(
        parts,
        node,
        { x: centre.x, y: centre.y + radius + LABEL_GAP * scale },
        scale,
        shown > 0 ? shown * labelFactor(weight) * presence : undefined
      )
    }
  })

// Each link, end to end. Its stroke doesn't scale with the world, so its
// width is in px.
export const paintLinks = (parts: MapParts, scene: Scene, frame: Frame) =>
  Effect.sync(() => {
    for (const link of scene.links) {
      const el = parts.links.get(link.id)
      const from = frame.places.get(link.source)
      const to = frame.places.get(link.target)
      if (el === undefined || from === undefined || to === undefined) continue
      // A line's ends, as a path's `d` is a CSS property (`placeDot`).
      write(el, "x1", `${from.x}`)
      write(el, "y1", `${from.y}`)
      write(el, "x2", `${to.x}`)
      write(el, "y2", `${to.y}`)
      const weight = frame.emphasis.links.get(link.id) ?? 0
      const width = linkWidth(link, frame.zoom) + linkRaise(weight)
      write(el, "stroke-width", `${width}`)
      write(el, "stroke-opacity", `${linkOpacity(link, weight)}`)
      // An end drawn on demand shows it only as far as it does.
      const { revealed } = frame.emphasis
      const endOf = (id: string) =>
        scene.dormant?.has(id) ? (revealed.get(id) ?? 0) : 1
      const ends = Math.min(endOf(link.source), endOf(link.target))
      writeOpacity(el, (frame.presence.get(link.id) ?? 1) * ends)
    }
  })

// The ring round the active node, or the one it is fading out from; or the
// selection's, outside it, so both show on one node.
export const paintRing = (
  parts: MapParts,
  node: SceneNode | undefined,
  frame: Frame,
  of: "active" | "selected" = "active"
) =>
  Effect.sync(() => {
    const { zoom, places, emphasis } = frame
    const ring = of === "active" ? parts.ring : parts.selection
    if (node === undefined) {
      write(ring, "display", "none")
      return
    }
    const at = places.get(node.id) ?? node
    write(ring, "display", null)
    write(ring, "transform", `translate(${at.x} ${at.y}) scale(${1 / zoom})`)
    const raise = nodeRaise(emphasis.nodes.get(node.id) ?? 0)
    const gap = of === "active" ? RING_GAP : SELECTION_GAP
    const radius = dotRadius(node, zoom) + raise + gap
    write(ring, "r", `${radius}`)
    const presence =
      (frame.presence.get(node.id) ?? 1) *
      shownBy(node, emphasis.revealed.get(node.id))
    writeOpacity(ring, (emphasis[of].get(node.id) ?? 0) * presence)
  })
