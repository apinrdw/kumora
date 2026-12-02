// What Investor Harbor's side panel shows of the node selected on the map
// (spec apinrdw/kumora#893, "Side panel"): its holding at the focus, the
// securities accounts it is held in, and its other holdings or other holders.
// Each figure of a holding is the read's row the graph drew the node or link
// from (`MapNode.holding`, `MapLink.holding`), whatever the focus.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type {
  InvestorHarborCustodianLink,
  InvestorHarborLink,
  InvestorHarborOffList,
} from "@/server/holdings/investor-harbor-schema"

import { type BandHolder, type FocusView, valuedOf } from "./investor-harbor"
import {
  type Band,
  BAND_TITLE,
  type MapLink,
  type MapNode,
  type ShownMove,
  shownMoveOf,
} from "./investor-harbor-graph"
import { nodeId } from "./investor-harbor-ids"

// One of the node's other holdings, or of its stock's other holders: the
// node at its other end, and the holding's stake, band and move.
export interface OtherHolding {
  readonly node: MapNode
  readonly stakeHundredths: number
  readonly band: Band | undefined
  readonly move: ShownMove | undefined
}

export interface NodeDetails {
  readonly node: MapNode
  // The holding the node is drawn at, valued as a band's but for its count
  // of stocks: none for an Off list node, a stock of the hop beyond, a
  // custodian or an ultimate beneficial owner with no stake.
  readonly holding: BandHolder | undefined
  // The holding an Off list node left.
  readonly left: InvestorHarborOffList | undefined
  // Its band, or the Off list, and of what: "5% and above in TRUE".
  readonly where: string
  // The holding's, the left one's last %, or a custodian's shares.
  readonly stake: {
    readonly hundredths: number | undefined
    readonly value: number | undefined
    readonly shares: number | undefined
  }
  // That holding's shares at each custodian: an above-5% holding's alone.
  readonly accounts: ReadonlyArray<InvestorHarborCustodianLink>
  // The most % first.
  readonly others: ReadonlyArray<OtherHolding>
}

const isLeft = (
  row: InvestorHarborLink | InvestorHarborOffList
): row is InvestorHarborOffList => "since" in row

// The link's end that isn't `id`, "" when neither is.
const otherEnd = ({ source, target }: MapLink, id: string) =>
  source === id ? target : target === id ? source : ""

// The stock a holder is drawn at a holding of.
const drawnIn = ({ kind, holding }: MapNode) =>
  kind === "holder" && holding !== undefined
    ? nodeId("stock", holding.code)
    : Effect.succeed(undefined)

// The holdings at the other end of the node's: those the hop beyond draws,
// a custodian focus's stocks or holders, never the focus, nor the end of the
// holding the node is drawn at; each with its own link's move.
const othersOf = Effect.fnUntraced(function* (focus: FocusView, node: MapNode) {
  const { nodes, links } = focus.graph
  const byId = new Map(nodes.map((each) => [each.id, each]))
  const own = yield* drawnIn(node)
  const others: Array<OtherHolding> = []
  for (const link of links) {
    if (link.kind !== "holding") continue
    const other = byId.get(otherEnd(link, node.id))
    if (other === undefined || other.focus || other.id === own) continue
    others.push({
      node: other,
      stakeHundredths: link.stakeHundredths,
      band: link.band,
      move:
        link.holding === undefined
          ? undefined
          : yield* shownMoveOf(link.holding),
    })
  }
  return others.sort(
    (a, b) =>
      b.stakeHundredths - a.stakeHundredths ||
      a.node.name.localeCompare(b.node.name)
  )
})

// What a holding is of, as the map's tooltip says it: a holder's stock, a
// stock's holder, and a custodian focus's own.
const ofText = (
  node: MapNode,
  focus: FocusView,
  { code, name }: { readonly code: StockCode; readonly name: string }
) => {
  const through = focus.kind === "custodian" ? ` through ${focus.title}` : ""
  return `${node.kind === "stock" ? ` held by ${name}` : ` in ${code}`}${through}`
}

// Where it stands: its holding's band, or the Off list, and of what.
const whereOf = (
  node: MapNode,
  focus: FocusView,
  row: InvestorHarborLink | InvestorHarborOffList | undefined
) =>
  Effect.sync(() => {
    if (row !== undefined)
      return `${isLeft(row) ? "Off list" : BAND_TITLE[row.band]}${ofText(node, focus, row)}`
    return node.ownerOnly ? "No stake on the map" : "A hop beyond the bands"
  })

// The details of the node of `id`, none for the focus or a node the map
// doesn't draw.
export const nodeDetailsOf = Effect.fnUntraced(function* (
  focus: FocusView,
  id: string
) {
  const node = focus.graph.nodes.find((each) => each.id === id)
  if (node === undefined || node.focus) return undefined
  const row = node.holding
  const left = row !== undefined && isLeft(row) ? row : undefined
  const holding =
    row === undefined || isLeft(row)
      ? undefined
      : yield* valuedOf(row, focus.stocks, undefined)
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
    where: yield* whereOf(node, focus, row),
    stake: {
      hundredths: row?.percentageHundredths,
      value: holding?.value,
      shares:
        holding?.shares ??
        (node.kind === "custodian" ? node.shares : undefined),
    },
    accounts,
    others: yield* othersOf(focus, node),
  } satisfies NodeDetails as NodeDetails
})
