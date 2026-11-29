// What the Holder map draws: its nodes and links, placed, coloured and named,
// and their sizes in px at a zoom. `map-drawing.tsx` renders them and
// `map-paint.ts` places them.
import { Effect } from "effect"

import { percentChangeText, percentOf } from "@/components/stocks/holder-cells"
import { KSEI_TYPE_LABELS } from "@/domain/holdings"
import { lotsOfShares } from "@/lib/format"
import {
  BAND_TITLE,
  type LinkMove,
  type MapGraph,
  type MapLink,
  type MapNode,
  MOVE_LABEL,
  type NodeMove,
  ORIGIN_LABEL,
} from "@/lib/holder-map-graph"
import { type Layout, type Ring, ringOf } from "@/lib/holder-map-layout"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

// A dot prints its code or type inside only from this radius in px.
const INSIDE_FROM = 10
// A stock's dot is never drawn smaller than this in px, the room its
// four-letter code takes at the 10 px it is printed in, so an outer-ring
// stock's code reads on a map fitted to view however many nodes it has
// (spec apinrdw/kumora#733, story 27).
const CODE_RADIUS = 13
// A link's narrowest, and an Off list's always, in px.
const MIN_LINK_WIDTH = 0.5
const OFF_LIST_WIDTH = 1
// Off list nodes and links are faded.
export const OFF_LIST_OPACITY = 0.5

export const ORIGIN_COLOR: Record<
  NonNullable<MapNode["origin"]> | "unknown",
  string
> = {
  local: "var(--origin-local)",
  foreign: "var(--origin-foreign)",
  mixed: "var(--text-secondary)",
  unknown: "var(--text-muted)",
}
export const STOCK_COLOR = "var(--accent-primary)"
// A custodian's dot and its links to the holders it holds for.
export const CUSTODIAN_COLOR = "var(--semantic-warning)"
// A link's colour by its holder's move: Holder moves' tones, a crossing of
// 5% toned as the Up or Down it is.
export const MOVE_COLOR: Record<LinkMove, string> = {
  new: "var(--semantic-info)",
  up: "var(--semantic-up)",
  down: "var(--semantic-down)",
  transfer: "var(--text-secondary)",
  unchanged: "var(--text-muted)",
  "up into 5%": "var(--semantic-up)",
  "down out of 5%": "var(--semantic-down)",
  "off list": "var(--semantic-neutral)",
}
export const SURFACE = "var(--bg-surface)"

// A holder's move: its label and change, or the period it left the list.
const moveText = Effect.fnUntraced(function* (move: NodeMove) {
  if (move.kind === "off list")
    return `Off list since ${yield* move.band === "5%" ? dayDateLabel(move.since) : monthLabel(move.since)}`
  return move.percentageChange === undefined
    ? MOVE_LABEL[move.kind]
    : `${MOVE_LABEL[move.kind]} ${yield* percentChangeText(move.percentageChange)}`
})

// A node's holding: a holder's % of a stock, or a stock's held by a holder.
const stakeText = Effect.fnUntraced(function* (node: MapNode) {
  if (node.stakeHundredths === undefined || node.holding === undefined)
    return undefined
  const of =
    node.kind === "stock"
      ? `held by ${node.holding.holderName}`
      : `of ${node.holding.code}`
  return `${yield* percentOf(node.stakeHundredths)} ${of}${node.offList ? " last" : ""}`
})

// A listed holder's origin and KSEI type; none for a stock, a custodian or
// an Off list holder, which no longer has them.
const metaText = (node: MapNode) =>
  Effect.sync(() =>
    node.kind !== "holder" || node.offList
      ? undefined
      : [
          node.origin === undefined
            ? "Origin unknown"
            : ORIGIN_LABEL[node.origin],
          node.investorType === undefined
            ? "Type unknown"
            : KSEI_TYPE_LABELS[node.investorType],
        ].join(" · ")
  )

// A node's tooltip: its name, its holding's stake, a holder's origin and
// type, and its move.
export const tooltipText = Effect.fnUntraced(function* (node: MapNode) {
  if (node.kind === "stock" && node.focus) return `${node.name} · focus stock`
  if (node.kind === "custodian")
    return [
      node.inside === undefined ? node.name : `${node.name} · ${node.inside}`,
      `Custodian of ${yield* lotsOfShares(node.shares ?? 0)} lots in view`,
    ].join("\n")
  const name =
    node.kind === "stock" && node.issuerName !== undefined
      ? `${node.name} · ${node.issuerName}`
      : node.name
  const lines = [
    name,
    yield* stakeText(node),
    yield* metaText(node),
    node.move === undefined ? undefined : yield* moveText(node.move),
  ]
  return lines.filter((line) => line !== undefined).join("\n")
})

// How a dot is drawn: the 5% band filled, the 1% band outlined, an Off list
// holder outlined, faded and dashed.
export type DotLook = "filled" | "outlined" | "off list"

// A node as drawn. Its place and radius are in layout units.
export interface SceneNode {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly radius: number
  // In px, whatever the zoom.
  readonly minRadius: number
  readonly look: DotLook
  readonly color: string
  // What the dot prints inside.
  readonly code: string | undefined
  readonly label: string
  readonly labelled: boolean
  readonly focus: boolean
  // Whether a click on it may refocus the map.
  readonly opens: boolean
  // Its tooltip, and its name to a screen reader.
  readonly text: string
}

// A link as drawn, its width in layout units.
export interface SceneLink {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly width: number
  readonly color: string
  readonly opacity: number
  readonly dashed: boolean
}

// A ring as drawn, round (0, 0): its place is its top, in layout units.
export interface SceneRing {
  readonly id: string
  readonly x: 0
  readonly y: number
  readonly label: string
  // The largest of its dots, which its label is drawn clear of.
  readonly largest: Pick<SceneNode, "radius" | "minRadius">
}

export interface Scene {
  // From the centre out.
  readonly rings: ReadonlyArray<SceneRing>
  readonly nodes: ReadonlyArray<SceneNode>
  // In the order painted.
  readonly links: ReadonlyArray<SceneLink>
}

const colorOf = (node: MapNode) =>
  Effect.succeed(
    node.offList
      ? MOVE_COLOR["off list"]
      : node.kind === "stock"
        ? STOCK_COLOR
        : node.kind === "custodian"
          ? CUSTODIAN_COLOR
          : ORIGIN_COLOR[node.origin ?? "unknown"]
  )

const lookOf = (node: MapNode) =>
  Effect.succeed<DotLook>(
    node.offList ? "off list" : node.band === "1%" ? "outlined" : "filled"
  )

// A link's colour and opacity, and its place in the order painted: the Off
// list's under the custodians', which have no move, under the rest.
const strokeOf = ({ move }: MapLink) =>
  Effect.succeed(
    move === "off list"
      ? { color: MOVE_COLOR[move], opacity: OFF_LIST_OPACITY, order: 0 }
      : move === undefined
        ? { color: CUSTODIAN_COLOR, opacity: 0.45, order: 1 }
        : {
            color: MOVE_COLOR[move],
            opacity: move === "unchanged" ? 0.55 : 0.85,
            order: 2,
          }
  )

const RING_LABEL: Record<Ring, string> = {
  ...BAND_TITLE,
  "off list": MOVE_LABEL["off list"],
}

// The layout's rings that one of `nodes` is on.
// Decision: the Holder map is laid out on band rings, by figures and ids alone
// (apps/dashboard/docs/adr/0145-the-holder-map-is-laid-out-on-band-rings-by-figures-and-ids-alone.md)
const ringsOf = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  layout: Layout,
  dots: ReadonlyMap<string, SceneNode>
) {
  const largest = new Map<Ring, SceneNode>()
  for (const node of nodes) {
    const ring = yield* ringOf(node)
    const dot = dots.get(node.id)
    if (ring === undefined || dot === undefined) continue
    const known = largest.get(ring)
    if (known === undefined || dot.radius > known.radius) largest.set(ring, dot)
  }
  const rings: Array<SceneRing> = []
  for (const { ring, radius } of layout.rings) {
    const dot = largest.get(ring)
    if (dot === undefined) continue
    rings.push({
      id: `ring ${ring}`,
      x: 0,
      y: -radius,
      label: RING_LABEL[ring],
      largest: { radius: dot.radius, minRadius: dot.minRadius },
    })
  }
  return rings
})

export const mapScene = Effect.fnUntraced(function* (
  graph: MapGraph,
  layout: Layout,
  showOffList: boolean
) {
  const nodes: Array<SceneNode> = []
  for (const node of graph.nodes) {
    const at = layout.positions[node.id]
    if (at === undefined || (node.offList && !showOffList)) continue
    nodes.push({
      id: node.id,
      x: at.x,
      y: at.y,
      radius: node.radius,
      minRadius: node.kind === "stock" ? CODE_RADIUS : 0,
      look: yield* lookOf(node),
      color: yield* colorOf(node),
      code: node.inside,
      label: node.label,
      labelled: node.labelled,
      focus: node.focus,
      opens: node.refocus !== undefined,
      text: yield* tooltipText(node),
    })
  }
  const drawn = new Map(nodes.map((node) => [node.id, node]))
  const rings = yield* ringsOf(graph.nodes, layout, drawn)
  const links: Array<SceneLink & { readonly order: number }> = []
  for (const link of graph.links) {
    if (!drawn.has(link.source) || !drawn.has(link.target)) continue
    links.push({
      id: link.id,
      source: link.source,
      target: link.target,
      width: link.width,
      dashed: link.move === "off list",
      ...(yield* strokeOf(link)),
    })
  }
  links.sort((a, b) => a.order - b.order)
  return { rings, nodes, links } satisfies Scene as Scene
})

// The sizes below are plain functions: a frame of `paintNodes` and
// `paintLinks` (map-paint.ts) asks each of every node or link, 3,000 nodes in
// 0.03 ms a frame against 1.7 with an Effect each.

// A dot's radius in px at `zoom`.
export const dotRadius = (
  { radius, minRadius }: Pick<SceneNode, "radius" | "minRadius">,
  zoom: number
) => Math.max(minRadius, radius * zoom)

// A link's width in px at `zoom`.
export const linkWidth = (
  { width, dashed }: Pick<SceneLink, "width" | "dashed">,
  zoom: number
) => (dashed ? OFF_LIST_WIDTH : Math.max(MIN_LINK_WIDTH, width * zoom))

// Whether the dot is big enough at `zoom` to print its code inside.
export const codePrinted = (
  node: Pick<SceneNode, "code" | "radius" | "minRadius">,
  zoom: number
) => node.code !== undefined && dotRadius(node, zoom) >= INSIDE_FROM

// How far the node's label is shown beside its dot, from 0 to 1: the focus's
// and its neighbours' always, and as far as the node is the active. A stock
// whose code is printed inside needs no label, but the node a search picked is
// labelled whatever it prints, to be found.
export const labelOpacity = (
  node: Pick<SceneNode, "code" | "label" | "labelled" | "radius" | "minRadius">,
  zoom: number,
  { active, searched }: { readonly active: number; readonly searched: number }
) =>
  node.label === node.code && codePrinted(node, zoom)
    ? searched
    : node.labelled
      ? 1
      : Math.max(active, searched)
