// The Holder map's filters (spec apinrdw/kumora#790, "Legend"): what each of
// the legend's entries hides, and what the map shows with some hidden.
import { Effect } from "effect"

import {
  type Band,
  BAND_TITLE,
  type LinkKind,
  type MapGraph,
  type MapKind,
  mapKindOf,
  type MapNode,
  MOVE_LABEL,
} from "./holder-map-graph"

// One entry of the legend, and what hiding it hides.
export type Filter =
  | Exclude<MapKind, "holder">
  | Band
  | "off list"
  | "local"
  | "foreign"

export interface LegendEntry {
  readonly key: Filter
  readonly label: string
}

// In the legend's order.
const FILTER_LABEL: Record<Filter, string> = {
  stock: "Stock",
  "5%": BAND_TITLE["5%"],
  "1%": BAND_TITLE["1%"],
  owner: "Ultimate beneficial owner",
  broker: "Broker",
  "custodian bank": "Custodian bank",
  "off list": MOVE_LABEL["off list"],
  local: "Local",
  foreign: "Foreign",
}
const FILTERS = [
  "stock",
  "5%",
  "1%",
  "owner",
  "broker",
  "custodian bank",
  "off list",
  "local",
  "foreign",
] as const satisfies ReadonlyArray<Filter>

type Hideable = Pick<
  MapNode,
  | "focus"
  | "offList"
  | "band"
  | "kind"
  | "inside"
  | "origin"
  | "owner"
  | "ownerOnly"
>

// The entries a node is hidden by (`hiddenBy`): none for the focus; an Off list
// node's alone, with the owners' when it is one; else a holding's band, whether
// a stock or a holder has it, or its kind, and a holder's origin, unless mixed
// or unknown.
const filtersOf = Effect.fnUntraced(function* (
  node: Hideable
): Effect.fn.Return<ReadonlyArray<Filter>> {
  if (node.focus) return []
  if (node.offList)
    return node.owner === undefined ? ["off list"] : ["off list", "owner"]
  const kind = yield* mapKindOf(node)
  const of = node.band ?? (kind === "holder" ? undefined : kind)
  return [of, kind === "holder" ? node.origin : undefined].filter(
    (filter) => filter !== undefined && filter !== "mixed"
  )
})

// Whether any of a node's entries is hidden; on the Off list, all: an owner
// that left is still an owner with the Off list hidden.
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const hiddenBy = Effect.fnUntraced(function* (
  node: Hideable,
  hidden: ReadonlySet<Filter>
) {
  const filters = yield* filtersOf(node)
  return node.offList
    ? filters.every((filter) => hidden.has(filter))
    : filters.some((filter) => hidden.has(filter))
})

// A link of each node of the hop beyond or custodian to one nearer the focus,
// which it goes with.
interface Nearer {
  readonly end: string
  readonly kind: LinkKind
}

const nearerOf = (graph: Graph) =>
  Effect.sync(() => {
    const hops = new Map(graph.nodes.map(({ id, hop }) => [id, hop]))
    const nearer = new Map<string, Array<Nearer>>()
    const offer = (id: string, end: string, kind: LinkKind) => {
      const [hop = 0, endHop = 0] = [hops.get(id), hops.get(end)]
      if (hop < 2 || endHop >= hop) return
      const known = nearer.get(id)
      if (known === undefined) nearer.set(id, [{ end, kind }])
      else known.push({ end, kind })
    }
    for (const { source, target, kind } of graph.links) {
      offer(source, target, kind)
      offer(target, source, kind)
    }
    return nearer
  })

type Graph = Pick<MapGraph, "nodes" | "links">

// Whether the owners' entry hides anything. Around an owner who holds nothing
// it would leave an empty map: the stocks that report them are all of it.
const ownersHideable = ({ nodes }: Pick<Graph, "nodes">) =>
  Effect.succeed(
    nodes.some(({ owner }) => owner !== undefined) &&
      !nodes.some(({ focus, ownerOnly }) => focus && ownerOnly)
  )

// `nodes` with no owner's mark or rows.
const unmarked = (nodes: ReadonlyArray<MapNode>) =>
  Effect.succeed(
    nodes.map((node) =>
      node.owner === undefined ? node : { ...node, owner: undefined }
    )
  )

// What the map shows with `hidden` hidden: the nodes it draws, fits, names,
// counts and labels for a search, and the links it may draw. Each node passes
// all its entries, and one of the hop beyond, or a custodian, has a link left
// to one shown nearer the focus, if it had any. The owners' entry hides their
// marks and links too.
export const shownGraph = Effect.fnUntraced(function* (
  graph: Graph,
  hidden: ReadonlySet<Filter>
): Effect.fn.Return<Graph> {
  if (hidden.size === 0) return graph
  const ownersHidden = hidden.has("owner") && (yield* ownersHideable(graph))
  const left = ({ kind }: { readonly kind: LinkKind }) =>
    !(ownersHidden && kind === "owner")
  const shown = new Set<string>()
  const nearer = yield* nearerOf(graph)
  // The hop beyond before the custodians, which may hang on it.
  for (const node of [...graph.nodes].sort((a, b) => a.hop - b.hop)) {
    if (yield* hiddenBy(node, hidden)) continue
    const ends = nearer.get(node.id)
    if (
      ends === undefined ||
      ends.some((link) => left(link) && shown.has(link.end))
    )
      shown.add(node.id)
  }
  const nodes = graph.nodes.filter(({ id }) => shown.has(id))
  return ownersHidden
    ? { nodes: yield* unmarked(nodes), links: graph.links.filter(left) }
    : { nodes, links: graph.links }
})

// The entries with something on the map that they hide, shown or not.
export const legendOf = Effect.fnUntraced(function* (graph: MapGraph) {
  const drawn = new Set((yield* Effect.forEach(graph.nodes, filtersOf)).flat())
  if (yield* ownersHideable(graph)) drawn.add("owner")
  return FILTERS.filter((key) => drawn.has(key)).map((key): LegendEntry => ({
    key,
    label: FILTER_LABEL[key],
  }))
})
