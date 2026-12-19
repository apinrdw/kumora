// Investor Harbor's filters (spec apinrdw/kumora#790, "Legend"): what each of
// the chip bar's chips hides, and what the map shows with some hidden.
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
} from "./investor-harbor-graph"

// What one chip of the chip bar hides.
export type Filter =
  | Exclude<MapKind, "holder">
  | Band
  | "off list"
  | "local"
  | "foreign"

// A chip of the chip bar: its filter and what it reads.
export interface FilterChip {
  readonly key: Filter
  readonly label: string
  // The Off list's alone: how many holdings it hides, what showing it adds.
  readonly count?: number
}

// In the chip bar's order.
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

type Graph = Pick<MapGraph, "nodes" | "links">

// How far out a node hangs on the rest: an owner that is no holder shares its
// hop with the stocks beyond, which may hang on it.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const depthOf = ({ hop, ownerOnly }: Pick<MapNode, "hop" | "ownerOnly">) =>
  Effect.succeed(hop * 2 - (ownerOnly ? 1 : 0))

// A link of a node of the hop beyond, or a custodian, to one it hangs on.
interface Hanging {
  readonly end: string
  readonly kind: LinkKind
}

// `graph`'s nodes from the focus out, each with what it hangs on: of its
// links, those to a node less deep. The focus and the first hop hang on none.
const hangingOf = Effect.fnUntraced(function* ({ nodes, links }: Graph) {
  const out: Array<{
    readonly node: MapNode
    readonly depth: number
    readonly on: Array<Hanging>
  }> = []
  for (const node of nodes)
    out.push({ node, depth: yield* depthOf(node), on: [] })
  const byId = new Map(out.map((each) => [each.node.id, each]))
  const hang = (id: string, end: string, kind: LinkKind) => {
    const [from, to] = [byId.get(id), byId.get(end)]
    if (from === undefined || to === undefined) return
    if (from.node.hop >= 2 && to.depth < from.depth) from.on.push({ end, kind })
  }
  for (const { source, target, kind } of links) {
    hang(source, target, kind)
    hang(target, source, kind)
  }
  return out.sort((a, b) => a.depth - b.depth)
})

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
// all its entries, and one that hangs on others has a link left to one of them
// shown. The owners' entry hides their marks and links too.
export const shownGraph = Effect.fnUntraced(function* (
  graph: Graph,
  hidden: ReadonlySet<Filter>
): Effect.fn.Return<Graph> {
  if (hidden.size === 0) return graph
  const ownersHidden = hidden.has("owner") && (yield* ownersHideable(graph))
  const left = ({ kind }: { readonly kind: LinkKind }) =>
    !(ownersHidden && kind === "owner")
  const shown = new Set<string>()
  for (const { node, on } of yield* hangingOf(graph)) {
    if (yield* hiddenBy(node, hidden)) continue
    if (on.length === 0 || on.some((link) => left(link) && shown.has(link.end)))
      shown.add(node.id)
  }
  const nodes = graph.nodes.filter(({ id }) => shown.has(id))
  return ownersHidden
    ? { nodes: yield* unmarked(nodes), links: graph.links.filter(left) }
    : { nodes, links: graph.links }
})

// The entries whose nodes are all drawn on demand, of the hop beyond or
// custodians, which the chip bar starts hidden: a hidden one then shows its
// nodes round the node emphasised alone, and a shown one for all. The owners'
// and the Off list's hide marks and nodes of the first hop, kept in the URL.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
export const onDemandOf = Effect.fnUntraced(function* ({
  nodes,
}: Pick<Graph, "nodes">) {
  const near = new Set<Filter>(["owner", "off list"])
  const far = new Set<Filter>()
  for (const node of nodes)
    for (const filter of yield* filtersOf(node))
      (node.hop >= 2 ? far : near).add(filter)
  return new Set([...far].filter((filter) => !near.has(filter)))
})

// What the map draws with `hidden` hidden: what it shows (`shownGraph`) of
// the entries hidden but those on demand (`onDemandOf`), and of it the nodes
// of the hop beyond and the custodians that are drawn only round the node
// emphasised: all but those of an entry on demand that is shown.
export const drawnGraph = Effect.fnUntraced(function* (
  graph: Graph,
  hidden: ReadonlySet<Filter>
) {
  const onDemand = yield* onDemandOf(graph)
  const hard = new Set([...hidden].filter((filter) => !onDemand.has(filter)))
  const shown = yield* shownGraph(graph, hard)
  const dormant = new Set<string>()
  for (const node of shown.nodes) {
    if (node.hop < 2) continue
    const filters = yield* filtersOf(node)
    const forAll =
      filters.some((filter) => onDemand.has(filter)) &&
      !(yield* hiddenBy(node, hidden))
    if (!forAll) dormant.add(node.id)
  }
  return { ...shown, dormant: dormant as ReadonlySet<string> }
})

// The chips with something on the map that they hide, shown or not, the
// Off list's with how many it hides.
export const chipsOf = Effect.fnUntraced(function* (graph: MapGraph) {
  const drawn = new Set((yield* Effect.forEach(graph.nodes, filtersOf)).flat())
  if (yield* ownersHideable(graph)) drawn.add("owner")
  const offList = graph.nodes.filter((node) => node.offList).length
  return FILTERS.filter((key) => drawn.has(key)).map((key): FilterChip =>
    key === "off list"
      ? { key, label: FILTER_LABEL[key], count: offList }
      : { key, label: FILTER_LABEL[key] }
  )
})
