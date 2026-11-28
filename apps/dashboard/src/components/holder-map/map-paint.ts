// Writes a frame of the Holder map to the SVG `map-drawing.tsx` renders: what
// a zoom, a tween or the active node moves. React renders none of these
// attributes, so it never undoes a frame.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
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
} from "./map-scene"

// A point in layout units.
export interface Place {
  readonly x: number
  readonly y: number
}

// What a frame shows of a scene.
export interface Frame {
  readonly zoom: number
  // Where each node is drawn, by id.
  readonly places: ReadonlyMap<string, Place>
  // How far each node and link still fading is in, as a morph has it
  // (map-morph.ts).
  readonly presence: ReadonlyMap<string, number>
  readonly emphasis: Emphasis
}

// What a frame writes to, by the attribute that names it: a node's is its
// slot's, the rest `map-drawing.tsx`'s.
export interface MapParts {
  readonly nodes: ReadonlyMap<string, SVGElement>
  readonly codes: ReadonlyMap<string, SVGElement>
  readonly labels: ReadonlyMap<string, SVGElement>
  readonly links: ReadonlyMap<string, SVGElement>
  readonly ring: SVGElement | null
}

// The gap between a dot and its label's middle, and its ring, in px.
const LABEL_GAP = 12
const RING_GAP = 3

// The elements of `world` that carry `data-<key>`, by its value.
const byKey = (world: Element, key: string) =>
  Effect.sync(
    () =>
      new Map(
        Array.from(
          world.querySelectorAll<SVGElement>(`[data-${key}]`),
          (el): [string, SVGElement] => [el.dataset[key] ?? "", el]
        )
      )
  )

export const mapParts = Effect.fnUntraced(function* (world: Element) {
  return {
    nodes: yield* byKey(world, "node"),
    codes: yield* byKey(world, "code"),
    labels: yield* byKey(world, "label"),
    links: yield* byKey(world, "link"),
    ring: world.querySelector<SVGElement>("[data-ring]"),
  } satisfies MapParts as MapParts
})

// Plain functions: called for every element of every frame.

// One the same as the last is left out: a browser would style its element
// again for it, at about 10 microseconds each under the app's styles, and most
// of a hover's are. A hover of 1,000 nodes took 67 ms a frame, and takes 17.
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

// Each of `nodes`: its dot, its code and its label. What is drawn at a node is
// in px, its place scaled back from the world's zoom, so it keeps its size on
// screen as the world zooms.
export const paintNodes = (
  parts: MapParts,
  nodes: Iterable<SceneNode>,
  frame: Frame
) =>
  Effect.sync(() => {
    const { zoom, emphasis } = frame
    for (const node of nodes) {
      const at = frame.places.get(node.id) ?? node
      const transform = `translate(${at.x} ${at.y}) scale(${1 / zoom})`
      const weight = emphasis.nodes.get(node.id) ?? 0
      const radius = dotRadius(node, zoom) + nodeRaise(weight)
      const presence = frame.presence.get(node.id) ?? 1
      const group = parts.nodes.get(node.id)
      write(group, "transform", transform)
      write(group?.firstElementChild, "r", `${radius}`)
      writeOpacity(group, presence)
      lowerBy(group, loweredBy(weight))
      const code = parts.codes.get(node.id)
      writeOpacity(code, presence)
      if (codePrinted(node, zoom)) {
        write(code, "display", null)
        write(code, "transform", transform)
        lowerBy(code, loweredBy(weight))
      } else write(code, "display", "none")
      const label = parts.labels.get(node.id)
      const shown = labelOpacity(node, zoom, {
        active: emphasis.active.get(node.id) ?? 0,
        searched: emphasis.searched.get(node.id) ?? 0,
      })
      if (shown > 0) {
        write(label, "display", null)
        write(label, "transform", transform)
        write(label, "y", `${radius + LABEL_GAP}`)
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
      write(el, "d", `M${from.x} ${from.y}L${to.x} ${to.y}`)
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
