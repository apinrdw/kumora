// Writes a frame of the Holder map to the SVG `map-drawing.tsx` renders: what
// a zoom, a tween or the active node moves. React renders none of these
// attributes, so it never undoes a frame.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { Effect } from "effect"

import {
  codePrinted,
  dotRadius,
  labelShown,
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
  // The node hovered or focused from the keyboard, and the one a search picked.
  readonly active: string | null
  readonly searched: string | undefined
  // How far each node and link still fading is in, as a morph has it
  // (map-morph.ts).
  readonly presence: ReadonlyMap<string, number>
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

// A plain function: called for every element of every frame.
const writeOpacity = (el: SVGElement | undefined, opacity: number) => {
  if (opacity === 1) el?.removeAttribute("opacity")
  else el?.setAttribute("opacity", `${opacity}`)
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
    const { zoom } = frame
    for (const node of nodes) {
      const at = frame.places.get(node.id) ?? node
      const transform = `translate(${at.x} ${at.y}) scale(${1 / zoom})`
      const radius = dotRadius(node, zoom)
      const presence = frame.presence.get(node.id) ?? 1
      const group = parts.nodes.get(node.id)
      group?.setAttribute("transform", transform)
      group?.firstElementChild?.setAttribute("r", `${radius}`)
      writeOpacity(group, presence)
      const code = parts.codes.get(node.id)
      writeOpacity(code, presence)
      if (codePrinted(node, zoom)) {
        code?.removeAttribute("display")
        code?.setAttribute("transform", transform)
      } else code?.setAttribute("display", "none")
      const label = parts.labels.get(node.id)
      writeOpacity(label, presence)
      if (labelShown(node, zoom, frame)) {
        label?.removeAttribute("display")
        label?.setAttribute("transform", transform)
        label?.setAttribute("y", `${radius + LABEL_GAP}`)
      } else label?.setAttribute("display", "none")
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
      el.setAttribute("d", `M${from.x} ${from.y}L${to.x} ${to.y}`)
      el.setAttribute("stroke-width", `${linkWidth(link, frame.zoom)}`)
      writeOpacity(el, frame.presence.get(link.id) ?? 1)
    }
  })

// The ring round the active node.
export const paintRing = (
  parts: MapParts,
  active: SceneNode | undefined,
  { zoom, places }: Frame
) =>
  Effect.sync(() => {
    if (active === undefined) {
      parts.ring?.setAttribute("display", "none")
      return
    }
    const at = places.get(active.id) ?? active
    parts.ring?.removeAttribute("display")
    parts.ring?.setAttribute(
      "transform",
      `translate(${at.x} ${at.y}) scale(${1 / zoom})`
    )
    parts.ring?.setAttribute("r", `${dotRadius(active, zoom) + RING_GAP}`)
  })
