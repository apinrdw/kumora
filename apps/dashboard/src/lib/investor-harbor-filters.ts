// Investor Harbor's filters (spec apinrdw/kumora#790, "Legend"): what each of
// the legend's entries hides, and what the map shows with some hidden.
import { Effect } from "effect"

import {
  type Band,
  BAND_TITLE,
  type MapGraph,
  type MapKind,
  mapKindOf,
  type MapNode,
  MOVE_LABEL,
} from "./investor-harbor-graph"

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
  "broker",
  "custodian bank",
  "off list",
  "local",
  "foreign",
] as const satisfies ReadonlyArray<Filter>

// The entries a node is hidden by, any of them: none for the focus, an Off list
// node's alone, a holding's band, whether a stock or a holder has it, else its
// kind, and a holder's origin, unless mixed or unknown.
const filtersOf = Effect.fnUntraced(function* (
  node: Pick<
    MapNode,
    "focus" | "offList" | "band" | "kind" | "inside" | "origin"
  >
): Effect.fn.Return<ReadonlyArray<Filter>> {
  if (node.focus) return []
  if (node.offList) return ["off list"]
  const kind = yield* mapKindOf(node)
  const of = node.band ?? (kind === "holder" ? undefined : kind)
  return [of, kind === "holder" ? node.origin : undefined].filter(
    (filter) => filter !== undefined && filter !== "mixed"
  )
})

// The links' ends nearer the focus than each node of the hop beyond or
// custodian, which it goes with.
const nearerOf = (graph: Pick<MapGraph, "nodes" | "links">) =>
  Effect.sync(() => {
    const hops = new Map(graph.nodes.map(({ id, hop }) => [id, hop]))
    const nearer = new Map<string, Array<string>>()
    const offer = (id: string, end: string) => {
      const [hop = 0, endHop = 0] = [hops.get(id), hops.get(end)]
      if (hop < 2 || endHop >= hop) return
      const known = nearer.get(id)
      if (known === undefined) nearer.set(id, [end])
      else known.push(end)
    }
    for (const { source, target } of graph.links) {
      offer(source, target)
      offer(target, source)
    }
    return nearer
  })

// What the map shows with `hidden` hidden: what it draws, fits, names, counts
// and labels for a search. Each passes all its entries, and one of the hop
// beyond, or a custodian, has a link left to one shown nearer the focus, if it
// had any.
export const shownNodes = Effect.fnUntraced(function* (
  graph: Pick<MapGraph, "nodes" | "links">,
  hidden: ReadonlySet<Filter>
) {
  if (hidden.size === 0) return graph.nodes
  const shown = new Set<string>()
  const nearer = yield* nearerOf(graph)
  // The hop beyond before the custodians, which may hang on it.
  for (const node of [...graph.nodes].sort((a, b) => a.hop - b.hop)) {
    if ((yield* filtersOf(node)).some((filter) => hidden.has(filter))) continue
    const ends = nearer.get(node.id)
    if (ends === undefined || ends.some((id) => shown.has(id)))
      shown.add(node.id)
  }
  return graph.nodes.filter(({ id }) => shown.has(id))
})

// The entries with a node on the map that they hide, shown or not.
export const legendOf = Effect.fnUntraced(function* (graph: MapGraph) {
  const drawn = new Set((yield* Effect.forEach(graph.nodes, filtersOf)).flat())
  return FILTERS.filter((key) => drawn.has(key)).map((key): LegendEntry => ({
    key,
    label: FILTER_LABEL[key],
  }))
})
