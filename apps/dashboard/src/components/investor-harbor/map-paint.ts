// Writes a frame of Investor Harbor to the SVG `map-drawing.tsx` renders: what
// a zoom, a tween or the active node moves. React renders none of these
// attributes, so it never undoes a frame.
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
} from "./map-emphasis"
import {
  codePrinted,
  dotRadius,
  labelOpacity,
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
  // A shared satellite's count; none of a node leaving.
  readonly shares?: ReadonlyMap<string, SVGElement>
  readonly labels: ReadonlyMap<string, SVGElement>
  readonly links: ReadonlyMap<string, SVGElement>
  // The one round the active node.
  readonly ring: SVGElement | null
}

// The sides a dot's SVG is rendered with, in the world's units.
export const PLACED = 100
// How far a code's baseline is under its dot's centre, in px.
const CODE_DROP = 3.5
// The gap between a dot and its label's middle, and its ring, in px.
const LABEL_GAP = 12
const RING_GAP = 3
// The gap between a ring's largest dot and the middle of its label, in px.
const CAPTION_GAP = 10
// How far up and right of a dot's centre a shared satellite's count is, by
// its radius.
const SHARE_AT = 0.95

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

export const mapParts = Effect.fnUntraced(function* (map: Element) {
  return {
    circles: yield* byKey(map, "circle"),
    captions: yield* byKey(map, "caption"),
    nodes: yield* byKey(map, "node"),
    codes: yield* byKey(map, "code"),
    shares: yield* byKey(map, "share"),
    labels: yield* byKey(map, "label"),
    links: yield* byKey(map, "link"),
    ring: map.querySelector<SVGElement>("[data-ring]"),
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

const CENTRE: Place = { x: 0, y: 0 }

// Each of `rings`: its circle, round its hub where it is an orbit, and its
// label over its top.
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
      write(circle, "r", `${-y}`)
      writeOpacity(circle, presence)
      const caption = parts.captions.get(ring.id)
      const over = dotRadius(ring.largest, zoom) + CAPTION_GAP
      write(caption, "y", `${y * zoom - over}`)
      writeOpacity(caption, presence)
    }
  })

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
    for (const node of nodes) {
      const at = frame.places.get(node.id) ?? node
      const weight = emphasis.nodes.get(node.id) ?? 0
      const radius = dotRadius(node, zoom) + nodeRaise(weight)
      const presence = frame.presence.get(node.id) ?? 1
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
      const share = parts.shares?.get(node.id)
      if (share !== undefined) {
        // At its dot's top right.
        write(share, "x", `${at.x * zoom + radius * SHARE_AT}`)
        write(share, "y", `${at.y * zoom - radius * SHARE_AT}`)
        writeOpacity(share, presence)
      }
      const label = parts.labels.get(node.id)
      const shown = labelOpacity(node, zoom, {
        active: emphasis.active.get(node.id) ?? 0,
        searched: emphasis.searched.get(node.id) ?? 0,
      })
      if (shown > 0) {
        write(label, "display", null)
        write(label, "x", `${at.x * zoom}`)
        write(label, "y", `${at.y * zoom + radius + LABEL_GAP}`)
        writeOpacity(label, shown * labelFactor(weight) * presence)
      } else write(label, "display", "none")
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
      writeOpacity(el, frame.presence.get(link.id) ?? 1)
    }
  })

// The ring round the active node, or the one it is fading out from.
export const paintRing = (
  parts: MapParts,
  node: SceneNode | undefined,
  frame: Frame
) =>
  Effect.sync(() => {
    const { zoom, places, emphasis } = frame
    if (node === undefined) {
      write(parts.ring, "display", "none")
      return
    }
    const at = places.get(node.id) ?? node
    write(parts.ring, "display", null)
    write(
      parts.ring,
      "transform",
      `translate(${at.x} ${at.y}) scale(${1 / zoom})`
    )
    const raise = nodeRaise(emphasis.nodes.get(node.id) ?? 0)
    const radius = dotRadius(node, zoom) + raise + RING_GAP
    write(parts.ring, "r", `${radius}`)
    const presence = frame.presence.get(node.id) ?? 1
    writeOpacity(parts.ring, (emphasis.active.get(node.id) ?? 0) * presence)
  })
