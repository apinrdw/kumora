// What Investor Harbor draws: its nodes and links, placed, coloured and named,
// and their sizes in px at a zoom. `map-drawing.tsx` renders them and
// `map-paint.ts` places them.
import { Effect } from "effect"

import { percentChangeText, percentOf } from "@/components/stocks/holder-cells"
import { KSEI_TYPE_LABELS } from "@/domain/holdings"
import { lotsOfShares, rupiah } from "@/lib/format"
import {
  BAND_TITLE,
  type MapGraph,
  type MapKind,
  mapKindOf,
  type MapLink,
  type MapNode,
  MOVE_LABEL,
  type NodeMove,
  ORIGIN_LABEL,
} from "@/lib/investor-harbor-graph"
import {
  type Layout,
  parentsOf,
  type Ring,
  ringOf,
} from "@/lib/investor-harbor-layout"
import { ownerRowText } from "@/lib/investor-harbor-owners"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { edgeDistance, type Shape } from "./map-shape"

// A dot prints its code inside only from this radius in px.
const INSIDE_FROM = 10
// A stock's dot is never drawn smaller than this in px, the room its
// four-letter code takes at the 10 px it is printed in, so an outer-ring
// stock's code reads on a map fitted to view however many nodes it has
// (spec apinrdw/kumora#733, story 27).
const CODE_RADIUS = 14
// The focus's, whose code is printed larger.
const FOCUS_CODE_RADIUS = 20
// Every node is labelled up to this many drawn (spec apinrdw/kumora#790,
// "Drawing").
const LABELLED_TO = 300
// A link's narrowest, and a dashed one's always, in px.
const MIN_LINK_WIDTH = 0.5
const DASHED_WIDTH = 1

export const ORIGIN_COLOR: Record<
  NonNullable<MapNode["origin"]> | "unknown",
  string
> = {
  local: "var(--origin-local)",
  foreign: "var(--origin-foreign)",
  mixed: "var(--text-secondary)",
  unknown: "var(--text-muted)",
}
// A holder's is its origin's.
export const KIND_COLOR: Record<Exclude<MapKind, "holder">, string> = {
  stock: "var(--accent-primary)",
  // Of no hue: each is a holding's, a custodian's or a move's.
  owner: "var(--text-primary)",
  broker: "var(--semantic-warning)",
  "custodian bank": "var(--semantic-info)",
}
export const OFF_LIST_COLOR = "var(--semantic-neutral)"
export const KIND_SHAPE = {
  stock: "circle",
  holder: "diamond",
  owner: "triangle",
  broker: "hexagon",
  "custodian bank": "hexagon",
} as const satisfies Record<MapKind, Shape>
export const LINK_COLOR = "var(--semantic-neutral)"
// What the map is drawn on.
export const GROUND = "var(--bg-canvas)"

// A holder's move: its label and change, or the period it left the list.
const moveText = Effect.fnUntraced(function* (move: NodeMove) {
  if (move.kind === "off list")
    return `Off list since ${yield* move.band === "5%" ? dayDateLabel(move.since) : monthLabel(move.since)}`
  return move.percentageChange === undefined
    ? MOVE_LABEL[move.kind]
    : `${MOVE_LABEL[move.kind]} ${yield* percentChangeText(move.percentageChange)}`
})

// A node's holding: a holder's % of a stock, or a stock's held by a holder,
// and what it is worth. The side panel names the day of its close.
const stakeText = Effect.fnUntraced(function* (node: MapNode) {
  if (node.stakeHundredths === undefined || node.holding === undefined)
    return undefined
  const of =
    node.kind === "stock"
      ? `held by ${node.holding.holderName}`
      : `of ${node.holding.code}`
  const stake = `${yield* percentOf(node.stakeHundredths)} ${of}${node.offList ? " last" : ""}`
  return node.value === undefined
    ? stake
    : `${stake} · ${yield* rupiah(node.value)}`
})

// A listed holder's origin and KSEI type; none for a stock, a custodian or
// an Off list holder, which no longer has them.
const metaText = (node: MapNode) =>
  Effect.map(mapKindOf(node), (kind) =>
    kind !== "holder" || node.offList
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

// Each of an owner's rows, under what it makes them: the owner of a stock, or
// on a stock that reports a holder focus, that. The focus's own are its
// stocks' to say, which it names.
const ownerText = Effect.fnUntraced(function* ({
  owner,
  focus,
  kind,
}: MapNode) {
  if (owner === undefined) return []
  if (kind === "stock")
    return [
      "Reports the focus as an ultimate beneficial owner",
      ...(yield* Effect.forEach(owner, ownerRowText)),
    ]
  const codes = [...new Set(owner.map(({ code }) => code))]
  return [
    `Ultimate beneficial owner of ${codes.join(", ")}`,
    ...(focus ? [] : yield* Effect.forEach(owner, ownerRowText)),
  ]
})

// A node's tooltip: its name, its holding's stake and value, a holder's origin
// and type, its move, and an owner's rows.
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
    ...(yield* ownerText(node)),
  ]
  return lines.filter((line) => line !== undefined).join("\n")
})

// How a dot is drawn: the 5% band filled, the 1% band outlined, an Off list
// node outlined, faded and dashed.
export type DotLook = "filled" | "outlined" | "off list"

// A node as drawn. Its place and radius, how far it reaches from its centre,
// are in layout units.
export interface SceneNode {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly radius: number
  // In px, whatever the zoom.
  readonly minRadius: number
  readonly shape: Shape
  readonly look: DotLook
  readonly color: string
  // Whether it is marked: a holder that is an ultimate beneficial owner too.
  readonly mark?: boolean
  // What the dot prints inside.
  readonly code: string | undefined
  readonly label: string
  // Whatever is active or searched.
  readonly labelled: boolean
  readonly focus: boolean
  // Whether a click on it may refocus the map.
  readonly opens: boolean
  // The node it hangs on: what it fans out from, or while that is hidden what
  // that hangs on, at the last the focus, which hangs on none.
  readonly hangs: string | undefined
  // Its tooltip, and its name to a screen reader.
  readonly text: string
}

// A link as drawn, its width in layout units.
export interface SceneLink {
  readonly id: string
  readonly source: string
  readonly target: string
  readonly width: number
  readonly opacity: number
  readonly dashed: boolean
  // An ultimate beneficial owner's, dotted in its colour: no stake.
  readonly owner?: boolean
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
  // What the filters hide, which a drag of what it hangs on moves all the
  // same, to be found there once shown.
  readonly hidden?: ReadonlyArray<Pick<SceneNode, "id" | "x" | "y" | "hangs">>
}

const colorOf = (node: MapNode, kind: MapKind) =>
  Effect.succeed(
    node.offList
      ? OFF_LIST_COLOR
      : kind === "holder"
        ? ORIGIN_COLOR[node.origin ?? "unknown"]
        : KIND_COLOR[kind]
  )

const lookOf = (node: MapNode) =>
  Effect.succeed<DotLook>(
    node.offList ? "off list" : node.band === "1%" ? "outlined" : "filled"
  )

// A node's dot but for its size.
export const dotOf = Effect.fnUntraced(function* (node: MapNode) {
  const kind = yield* mapKindOf(node)
  return {
    shape: KIND_SHAPE[kind],
    look: yield* lookOf(node),
    color: yield* colorOf(node, kind),
    ...(kind === "holder" && node.owner !== undefined ? { mark: true } : {}),
  }
})

// A link's opacity, and its place in the order painted, the faintest first:
// the Off list's, an owner's beside those of a node that hangs on another (`parentsOf`), the rest
// of the hop beyond's and the custodians', and the focus's own.
const strokeOf = (
  { kind, source, target }: MapLink,
  focus: string | undefined,
  parents: Effect.Success<ReturnType<typeof parentsOf>>
) =>
  Effect.sync(() => {
    if (kind === "off list") return { opacity: 0.4, order: 0 }
    if (kind === "owner") return { opacity: 0.48, order: 2 }
    if (source === focus || target === focus) return { opacity: 0.65, order: 3 }
    const held =
      parents.get(source)?.node.id === target ||
      parents.get(target)?.node.id === source
    return held ? { opacity: 0.48, order: 2 } : { opacity: 0.2, order: 1 }
  })

const RING_LABEL: Record<Ring, string> = {
  ...BAND_TITLE,
  "off list": MOVE_LABEL["off list"],
}

// The layout's rings that one of `nodes` is on.
// Decision: Investor Harbor is laid out on band rings, by figures and ids alone
// (apps/dashboard/docs/adr/0148-investor-harbor-is-laid-out-on-band-rings-by-figures-and-ids-alone.md)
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

// The node of `shown` that each of `nodes` hangs on.
const hangsOf = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  shown: ReadonlyArray<MapNode>,
  parents: Effect.Success<ReturnType<typeof parentsOf>>
) {
  const ids = new Set(shown.map(({ id }) => id))
  const focus = nodes.find((node) => node.focus)?.id
  const hangs = new Map<string, string | undefined>()
  for (const { id, focus: none } of nodes) {
    let parent = parents.get(id)?.node.id
    // Each is nearer the focus than the one before.
    while (parent !== undefined && !ids.has(parent))
      parent = parents.get(parent)?.node.id
    hangs.set(id, none ? undefined : (parent ?? focus))
  }
  return { focus, hangs }
})

const hiddenOf = (
  nodes: ReadonlyArray<MapNode>,
  { positions }: Layout,
  hangs: ReadonlyMap<string, string | undefined>
) =>
  Effect.sync(() =>
    nodes.flatMap(({ id }) => {
      const at = positions[id]
      return at === undefined ? [] : [{ id, ...at, hangs: hangs.get(id) }]
    })
  )

// What is drawn of `graph`: what is `shown` of it (`shownGraph`).
export const mapScene = Effect.fnUntraced(function* (
  graph: MapGraph,
  layout: Layout,
  { nodes: nodesShown, links: linksShown }: Pick<MapGraph, "nodes" | "links">
) {
  const shown = nodesShown.filter(({ id }) => layout.positions[id])
  const parents = yield* parentsOf(graph)
  const { focus, hangs } = yield* hangsOf(graph.nodes, shown, parents)
  const nodes: Array<SceneNode> = []
  for (const node of shown) {
    const at = layout.positions[node.id]
    if (at === undefined) continue
    const kind = yield* mapKindOf(node)
    nodes.push({
      id: node.id,
      x: at.x,
      y: at.y,
      radius: node.radius,
      minRadius:
        kind !== "stock" ? 0 : node.focus ? FOCUS_CODE_RADIUS : CODE_RADIUS,
      ...(yield* dotOf(node)),
      code: node.inside,
      label: node.label,
      labelled: node.labelled || shown.length <= LABELLED_TO,
      focus: node.focus,
      opens: node.refocus !== undefined,
      hangs: hangs.get(node.id),
      text: yield* tooltipText(node),
    })
  }
  const drawn = new Map(nodes.map((node) => [node.id, node]))
  const rings = yield* ringsOf(graph.nodes, layout, drawn)
  const links: Array<SceneLink & { readonly order: number }> = []
  for (const link of linksShown) {
    if (!drawn.has(link.source) || !drawn.has(link.target)) continue
    links.push({
      id: link.id,
      source: link.source,
      target: link.target,
      width: link.width,
      dashed: link.kind !== "holding",
      ...(link.kind === "owner" ? { owner: true } : {}),
      ...(yield* strokeOf(link, focus, parents)),
    })
  }
  links.sort((a, b) => a.order - b.order)
  const hidden = yield* hiddenOf(
    graph.nodes.filter(({ id }) => !drawn.has(id)),
    layout,
    hangs
  )
  return { rings, nodes, links, hidden } satisfies Scene as Scene
})

// The sizes below are plain functions: a frame of `paintNodes` and
// `paintLinks` (map-paint.ts) asks each of every node or link, 3,000 nodes in
// 0.03 ms a frame against 1.7 with an Effect each; `dotDistance` is asked as
// `edgeDistance` (map-shape.ts) is.

// A dot's radius in px at `zoom`.
export const dotRadius = (
  { radius, minRadius }: Pick<SceneNode, "radius" | "minRadius">,
  zoom: number
) => Math.max(minRadius, radius * zoom)

// How far `at` is from the edge of a dot drawn at `place`, both in layout
// units, in px at `zoom`; less than 0 inside it.
export const dotDistance = (
  node: Pick<SceneNode, "shape" | "radius" | "minRadius">,
  place: { readonly x: number; readonly y: number },
  at: { readonly x: number; readonly y: number },
  zoom: number
) =>
  edgeDistance(
    node.shape,
    (at.x - place.x) * zoom,
    (at.y - place.y) * zoom,
    dotRadius(node, zoom)
  )

// A link's width in px at `zoom`.
export const linkWidth = (
  { width, dashed }: Pick<SceneLink, "width" | "dashed">,
  zoom: number
) => (dashed ? DASHED_WIDTH : Math.max(MIN_LINK_WIDTH, width * zoom))

// Whether the dot is big enough at `zoom` to print its code inside.
export const codePrinted = (
  node: Pick<SceneNode, "code" | "radius" | "minRadius">,
  zoom: number
) => node.code !== undefined && dotRadius(node, zoom) >= INSIDE_FROM

// How far the node's label is shown under its dot, from 0 to 1: a labelled
// node's always, another's as far as it is the active. A stock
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
