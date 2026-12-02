// What Investor Harbor's side panel shows of the node selected on the map
// (spec apinrdw/kumora#893, "Side panel"): its holding at the focus, the
// securities accounts it is held in, and its other holdings or other holders.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"
import type {
  InvestorHarborCustodianLink,
  InvestorHarborOffList,
} from "@/server/holdings/investor-harbor-schema"

import type { BandHolder, FocusView } from "./investor-harbor"
import type { Band, MapNode, ShownMove } from "./investor-harbor-graph"
import { nodeId, placeOf } from "./investor-harbor-ids"

// One of the node's other holdings, or of its stock's other holders: the
// node at its other end, and the holding's stake, band and move.
export interface OtherHolding {
  readonly node: MapNode
  readonly stakeHundredths: number
  readonly band: Band | undefined
  // Undefined where the hop beyond doesn't list it.
  readonly move: ShownMove | undefined
}

export interface NodeDetails {
  readonly node: MapNode
  // Its holding of the focus's bands, or the one it left; neither for a
  // node of the hop beyond or an ultimate beneficial owner with no stake.
  readonly holding: BandHolder | undefined
  readonly left: InvestorHarborOffList | undefined
  // That holding's shares at each custodian: an above-5% holding's alone.
  readonly accounts: ReadonlyArray<InvestorHarborCustodianLink>
  // The most % first.
  readonly others: ReadonlyArray<OtherHolding>
}

// A holding's end that is the focus's own: a holder focus's stock, or
// another focus's holder.
const ownEnd = (
  focus: FocusView["kind"],
  { holder, code }: { readonly holder: HolderKey; readonly code: StockCode }
) => (focus === "holder" ? nodeId("stock", code) : nodeId("holder", holder))

// The holding between a stock and a holder, by its place.
const placeOfEnds = (one: MapNode, other: MapNode) => {
  const stock = [one, other].find(({ kind }) => kind === "stock")?.refocus
  const holder = [one, other].find(({ kind }) => kind === "holder")?.refocus
  return stock !== undefined &&
    "stock" in stock &&
    holder !== undefined &&
    "holder" in holder
    ? placeOf(stock.stock, holder.holder)
    : Effect.succeed(undefined)
}

// The holdings at the other end of the node's: those the hop beyond draws,
// a custodian focus's stocks or holders, never the focus.
const othersOf = Effect.fnUntraced(function* (focus: FocusView, node: MapNode) {
  const { nodes, links } = focus.graph
  const byId = new Map(nodes.map((each) => [each.id, each]))
  const moves = new Map<string, ShownMove>()
  for (const holding of focus.beyond)
    moves.set(yield* placeOf(holding.code, holding.holder), holding.shownMove)
  const others: Array<OtherHolding> = []
  for (const link of links) {
    if (link.kind !== "holding") continue
    const end =
      link.source === node.id
        ? link.target
        : link.target === node.id
          ? link.source
          : undefined
    const other = byId.get(end ?? "")
    if (other === undefined || other.focus) continue
    const place = yield* placeOfEnds(node, other)
    others.push({
      node: other,
      stakeHundredths: link.stakeHundredths,
      band: link.band,
      move: place === undefined ? undefined : moves.get(place),
    })
  }
  return others.sort(
    (a, b) =>
      b.stakeHundredths - a.stakeHundredths ||
      a.node.name.localeCompare(b.node.name)
  )
})

// The details of the node of `id`, none for the focus or a node the map
// doesn't draw.
export const nodeDetailsOf = Effect.fnUntraced(function* (
  focus: FocusView,
  id: string
) {
  const node = focus.graph.nodes.find((each) => each.id === id)
  if (node === undefined || node.focus) return undefined
  let holding: BandHolder | undefined
  for (const { holders } of focus.bands)
    for (const each of holders)
      if ((yield* ownEnd(focus.kind, each)) === id) holding ??= each
  let left: InvestorHarborOffList | undefined
  if (node.offList)
    for (const each of focus.offList)
      if ((yield* ownEnd(focus.kind, each)) === id) left ??= each
  const accounts =
    holding === undefined
      ? []
      : focus.accounts.filter(
          ({ code, holder }) =>
            code === holding.code && holder === holding.holder
        )
  return {
    node,
    holding,
    left,
    accounts,
    others: yield* othersOf(focus, node),
  } satisfies NodeDetails as NodeDetails
})
