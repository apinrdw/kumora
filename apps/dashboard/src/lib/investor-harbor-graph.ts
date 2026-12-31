// Investor Harbor's graph (spec apinrdw/kumora#733, "View model"): the
// read's holdings as the nodes and links the map draws.
import type { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { CustodianId, HolderKey, KseiType } from "@/domain/holdings"
import type { ListedPrice } from "@/domain/share-splits"
import type {
  InvestorHarborCustodianLink,
  InvestorHarborLink,
  InvestorHarborOffList,
} from "@/server/holdings/investor-harbor-schema"

import { type NodeKind, nodeId, placeOf } from "./investor-harbor-ids"
import type { Hop } from "./investor-harbor-layout"
import {
  type MapOwner,
  ownerFocus,
  type OwnerRow,
} from "./investor-harbor-owners"
import type { ReportedStock } from "./investor-harbor-reported"
import { dayDateLabel, monthLabel } from "./stock-page-display"

export type Band = InvestorHarborLink["band"]

type Origin = InvestorHarborLink["origin"]

// What a holding shows: its crossing of 5% between the bands' periods, else
// its stored move, else Unchanged.
export type ShownMove =
  | NonNullable<InvestorHarborLink["move"]>["kind"]
  | NonNullable<InvestorHarborLink["crossing"]>["kind"]
  | "unchanged"

// What a link is of: a holding, one the focus left, a holder's shares at a
// custodian, or an ultimate beneficial owner's row.
export type LinkKind = "holding" | "off list" | "custodian" | "owner"

// A node's move, as its tooltip names it.
export type NodeMove =
  | {
      readonly kind: ShownMove
      // Its % of the stock's change × 100; undefined when none is stored,
      // and for a crossing of 5%.
      readonly percentageChange: number | undefined
    }
  | {
      readonly kind: "off list"
      // The report it left, and the period it left.
      readonly band: Band
      readonly since: WibDate
    }

// The search a node's click navigates to: a stock's or a holder's. A
// custodian focus is reached by its URL alone.
export type Refocus =
  | { readonly stock: StockCode }
  // `of` as the URL's (lib/investor-harbor-search.ts).
  | { readonly holder: HolderKey; readonly of?: StockCode }

// One dot of the graph.
export interface MapNode {
  // `nodeId` of its kind and key: unique in the graph, stable across
  // reloads.
  readonly id: string
  readonly kind: NodeKind
  // A stock's code; a holder's name as published; a custodian's name.
  readonly name: string
  // A stock's issuer name; undefined on a holder.
  readonly issuerName: string | undefined
  // What the dot prints inside: a stock's code, a custodian's broker code.
  readonly inside: string | undefined
  // Its holding's band, filled or outlined; undefined on the focus and a
  // stock of the hop beyond.
  readonly band: Band | undefined
  readonly origin: Origin
  readonly investorType: KseiType | undefined
  // The read's row it is drawn at, which the side panel's details read
  // (lib/investor-harbor-details.ts): a holder's holding of a stock, at its
  // largest for a node of the hop beyond or a custodian focus's holder, or a
  // holder focus's of a stock; for an Off list node, the holding it left.
  // Undefined on a stock focus, the hop beyond's stocks, a custodian and an
  // ultimate beneficial owner with no stake.
  readonly holding: InvestorHarborLink | InvestorHarborOffList | undefined
  // That holding's % × 100.
  readonly stakeHundredths: number | undefined
  // Its holding's; a custodian's, its links' summed.
  readonly shares: number | undefined
  // Its holding's, in rupiah at the as-of day's close; undefined without a
  // holding or a close, and on the Off list.
  readonly value: number | undefined
  // How far the dot reaches from its centre, in layout units: one of the
  // focus's own following its stake's value (`sizedByValue`).
  readonly radius: number
  readonly focus: boolean
  // The ring it is laid out on goes by it.
  // Decision: Investor Harbor's holders keep band rings and their satellites circle them
  // (apps/dashboard/docs/adr/0162-investor-harbors-holders-keep-band-rings-and-their-satellites-circle-them.md)
  readonly hop: Hop
  // A holding the focus left: drawn faded and dashed, hidden by the Off
  // list toggle.
  readonly offList: boolean
  // Its holding's; undefined without one.
  readonly move: NodeMove | undefined
  // An ultimate beneficial owner's rows, which mark a holder, or those by
  // which a stock reports a holder focus; undefined on any other node.
  readonly owner: ReadonlyArray<OwnerRow> | undefined
  // An ultimate beneficial owner that is no holder, now or before.
  readonly ownerOnly: boolean
  // The focus and its direct neighbours, labelled however many nodes are
  // drawn (map-scene.ts).
  readonly labelled: boolean
  // Undefined on a custodian, which takes no click.
  readonly refocus: Refocus | undefined
}

// One line between two nodes (`LinkKind`).
export interface MapLink {
  readonly id: string
  readonly source: string
  readonly target: string
  // None on an owner's.
  readonly band: Band | undefined
  // A custodian link's: the % its shares there are of each stock, summed. An
  // owner's: 0.
  readonly stakeHundredths: number
  // In layout units, following the stake.
  readonly width: number
  readonly kind: LinkKind
  // An owner's: the rows it is of, each with its figure as printed, none
  // summed.
  readonly owner: ReadonlyArray<OwnerRow> | undefined
  // A holding link's: the read's row it draws.
  readonly holding: InvestorHarborLink | undefined
}

// A custodian the map draws, as its side panel lists it.
export interface MapCustodian {
  readonly id: CustodianId
  readonly broker: BrokerCode | undefined
  readonly name: string
  // Its links' shares, summed.
  readonly shares: number
  // The holders whose links they are.
  readonly holders: number
}

// What the graph is drawn around.
export type GraphFocus =
  | {
      readonly kind: "stock"
      readonly code: StockCode
      readonly issuerName: string | undefined
    }
  | {
      readonly kind: "holder"
      readonly key: HolderKey
      // The one stock it is within, if any.
      readonly of: StockCode | undefined
      readonly title: string
    }
  | {
      readonly kind: "custodian"
      readonly id: CustodianId
      readonly broker: BrokerCode | undefined
      readonly title: string
      // Its book's holders, in the side panel's order.
      readonly holders: ReadonlyArray<{
        readonly key: HolderKey
        readonly shares: number
      }>
    }

export interface MapGraph {
  // The focus and the day it is drawn as of: one map across reloads, as a
  // search's pick is kept for. The layout is keyed on the nodes and links
  // (lib/investor-harbor-layout.ts, `layoutInputOf`).
  readonly key: string
  // The focus first, then the side panel's holdings in its order, the Off
  // list, the second hop, the owners that aren't holders, the stocks that
  // only report one, then the custodians.
  readonly nodes: ReadonlyArray<MapNode>
  readonly links: ReadonlyArray<MapLink>
}

export const BAND_TITLE: Record<Band, string> = {
  "5%": "5% and above",
  "1%": "1% to 5%",
}

// The period a band's report is of: a trading day or an above-1% month.
export const periodLabel = (band: Band, date: WibDate) =>
  band === "5%" ? dayDateLabel(date) : monthLabel(date)

export const ORIGIN_LABEL: Record<NonNullable<Origin>, string> = {
  local: "Local",
  foreign: "Foreign",
  mixed: "Local and foreign",
}

// Investor Tides' order, then the crossings of 5%, then Off list.
export const MOVE_LABEL: Record<NodeMove["kind"], string> = {
  new: "New",
  up: "Up",
  down: "Down",
  transfer: "Transfer",
  unchanged: "Unchanged",
  "up into 5%": "Up into 5%",
  "down out of 5%": "Down out of 5%",
  "off list": "Off list",
}

// The focus's radius; a satellite's, a holder's or, with its code inside, a
// stock's; and a node of nothing yet, an owner's. The focus's own stakes are
// sized by value (`valueRadiusOf`).
const FOCUS_RADIUS = 34
const HOLDER_RADIUS = 12
const STOCK_RADIUS = 18
const SATELLITE_RADIUS = 8
// A stake's dot: its least radius, plus its growth with the square root of
// its value as a part of the map's largest, so a dot's area follows the
// value; and a stake's with no value, or left, fixed and small.
const VALUE_LEAST = 6
const VALUE_GROWTH = 22
const NO_CLOSE_RADIUS = 6
// A link's width at 0% and per %.
const LINK_WIDTH = 0.6
const WIDTH_PER_PERCENT = 0.12

// A bare node's radius, by kind.
const BARE_RADIUS: Record<NodeKind, number> = {
  stock: STOCK_RADIUS,
  holder: HOLDER_RADIUS,
  custodian: STOCK_RADIUS,
}

export const shownMoveOf = (link: InvestorHarborLink) =>
  Effect.succeed<ShownMove>(
    link.crossing?.kind ?? link.move?.kind ?? "unchanged"
  )

// The move whose figures a holding shows beside its chip, so both are of one
// comparison: none for a crossing of 5%, which is across the bands' periods,
// while the stored move's change is the day's or the month's alone.
export const shownChangeOf = ({
  crossing,
  move,
}: Pick<InvestorHarborLink, "crossing" | "move">) =>
  Effect.succeed(crossing === undefined ? move : undefined)

// A holding's value in rupiah: its shares at its stock's close of the as-of
// day, as its band's list counts them; undefined when it has none, or while a
// split between the two is held.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const valueOf = (
  { code, band, shares }: Pick<InvestorHarborLink, "code" | "band" | "shares">,
  prices: Stocks["prices"]
) =>
  Effect.sync(() => {
    const price = prices[band].get(code)
    return typeof price === "number" ? shares * price : undefined
  })

// A stake's radius by its value, out of the map's `largest`: fixed and small
// with none, as with no close that day or a held split.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const valueRadiusOf = (value: number | undefined, largest: number) =>
  Effect.succeed(
    value === undefined
      ? NO_CLOSE_RADIUS
      : VALUE_LEAST +
          VALUE_GROWTH *
            Math.sqrt(largest > 0 ? Math.max(0, value) / largest : 0)
  )

// A link's width, following the %.
const widthOf = (hundredths: number) =>
  Effect.succeed(LINK_WIDTH + (WIDTH_PER_PERCENT * hundredths) / 100)

// A node with nothing drawn on it yet but its kind, id and name.
const bare = Effect.fnUntraced(function* (
  kind: NodeKind,
  key: string,
  name: string,
  refocus: Refocus | undefined
) {
  return {
    id: yield* nodeId(kind, key),
    kind,
    name,
    issuerName: undefined,
    inside: undefined,
    band: undefined,
    origin: undefined,
    investorType: undefined,
    holding: undefined,
    stakeHundredths: undefined,
    shares: undefined,
    value: undefined,
    radius: BARE_RADIUS[kind],
    focus: false,
    hop: kind === "custodian" ? 3 : 2,
    offList: false,
    move: undefined,
    owner: undefined,
    ownerOnly: false,
    labelled: false,
    refocus,
  } satisfies MapNode as MapNode
})

const stockNode = Effect.fnUntraced(function* (
  code: StockCode,
  issuers: ReadonlyMap<StockCode, string>
) {
  return {
    ...(yield* bare("stock", code, code, { stock: code })),
    issuerName: issuers.get(code),
    inside: code,
  } satisfies MapNode as MapNode
})

const holderNode = (holder: HolderKey, name: string) =>
  bare("holder", holder, name, { holder })

// What the read says of the stocks in view, by code: each one's issuer name,
// its close of the as-of day, that close for a share as each band's list
// counts it, and the ex-date of the split that sets the two apart
// (domain/share-splits.ts).
export interface Stocks {
  readonly issuers: ReadonlyMap<StockCode, string>
  readonly closes: ReadonlyMap<StockCode, number> | "not read"
  readonly prices: Readonly<Record<Band, ReadonlyMap<StockCode, ListedPrice>>>
  readonly uncounted: Readonly<Record<Band, ReadonlyMap<StockCode, WibDate>>>
}

// A holding's node at its other end: a holder of a stock, or a stock of a
// holder.
const heldNode = Effect.fnUntraced(function* (
  link: InvestorHarborLink,
  end: "holder" | "stock",
  { issuers, prices }: Stocks
) {
  // As a satellite's: the focus's own are sized by value (`sizedByValue`).
  const base: MapNode =
    end === "holder"
      ? {
          ...(yield* holderNode(link.holder, link.name)),
          origin: link.origin,
          investorType: link.investorType,
          radius: SATELLITE_RADIUS,
        }
      : yield* stockNode(link.code, issuers)
  return {
    ...base,
    band: link.band,
    holding: link,
    stakeHundredths: link.percentageHundredths,
    shares: link.shares,
    value: yield* valueOf(link, prices),
    move: {
      kind: yield* shownMoveOf(link),
      percentageChange: (yield* shownChangeOf(link))?.percentageChange,
    },
  } satisfies MapNode as MapNode
})

// A holding the focus left, no neighbour of it: it no longer holds.
const offListNode = Effect.fnUntraced(function* (
  left: InvestorHarborOffList,
  end: "holder" | "stock",
  issuers: ReadonlyMap<StockCode, string>
) {
  return {
    ...(end === "holder"
      ? yield* holderNode(left.holder, left.name)
      : yield* stockNode(left.code, issuers)),
    band: left.band,
    holding: left,
    stakeHundredths: left.percentageHundredths,
    hop: 1,
    offList: true,
    move: { kind: "off list", band: left.band, since: left.since },
  } satisfies MapNode as MapNode
})

const linkOf = Effect.fnUntraced(function* (
  source: string,
  target: string,
  band: Band | undefined,
  hundredths: number,
  kind: LinkKind,
  owner?: ReadonlyArray<OwnerRow>
) {
  return {
    id: `${source}->${target}`,
    source,
    target,
    band,
    stakeHundredths: hundredths,
    width: yield* widthOf(hundredths),
    kind,
    owner,
    holding: undefined,
  } satisfies MapLink as MapLink
})

// A holding's link, from its stock or from its holder.
const holdingLink = Effect.fnUntraced(function* (
  link: InvestorHarborLink,
  from: "stock" | "holder"
) {
  const stock = yield* nodeId("stock", link.code)
  const holder = yield* nodeId("holder", link.holder)
  const [source, target] = from === "stock" ? [stock, holder] : [holder, stock]
  return {
    ...(yield* linkOf(
      source,
      target,
      link.band,
      link.percentageHundredths,
      "holding"
    )),
    holding: link,
  } satisfies MapLink as MapLink
})

// Each holding's node id at `end`, its largest holding kept: the hop
// beyond's one node however many links reach it.
const largestBy = Effect.fnUntraced(function* (
  holdings: ReadonlyArray<InvestorHarborLink>,
  end: "holder" | "stock"
) {
  const largest = new Map<string, InvestorHarborLink>()
  for (const holding of holdings) {
    const id = yield* nodeId(
      end,
      end === "stock" ? holding.code : holding.holder
    )
    const known = largest.get(id)
    if (
      known === undefined ||
      holding.percentageHundredths > known.percentageHundredths
    )
      largest.set(id, holding)
  }
  return largest
})

// The second hop's far nodes, one each by id: a stock focus's holders'
// other stocks, or a holder focus's stocks' other holders, each drawn at
// its largest holding.
const outerNodes = Effect.fnUntraced(function* (
  hops: ReadonlyArray<InvestorHarborLink>,
  end: "holder" | "stock",
  stocks: Stocks
) {
  const nodes: Array<MapNode> = []
  const largest = [...(yield* largestBy(hops, end))].sort(([a], [b]) =>
    a.localeCompare(b)
  )
  for (const [, hop] of largest)
    nodes.push(
      end === "stock"
        ? yield* stockNode(hop.code, stocks.issuers)
        : yield* heldNode(hop, end, stocks)
    )
  return nodes
})

const byPlace = (holdings: ReadonlyArray<InvestorHarborLink>) =>
  Effect.sync(() =>
    [...holdings].sort(
      (a, b) => a.code.localeCompare(b.code) || a.holder.localeCompare(b.holder)
    )
  )

// A custodian's node: its broker code inside.
const custodianNode = Effect.fnUntraced(function* (custodian: MapCustodian) {
  return {
    ...(yield* bare("custodian", custodian.id, custodian.name, undefined)),
    inside: custodian.broker,
    shares: custodian.shares,
  } satisfies MapNode as MapNode
})

// One link a custodian and holder, however many stocks the holder holds
// there: the % of each stock its shares there are, summed.
const custodianLinksOf = Effect.fnUntraced(function* (
  custodians: ReadonlyArray<InvestorHarborCustodianLink>,
  holdings: ReadonlyArray<InvestorHarborLink>
) {
  const held = new Map<string, InvestorHarborLink>()
  for (const holding of holdings)
    held.set(yield* placeOf(holding.code, holding.holder), holding)
  const stakes = new Map<
    string,
    { source: string; target: string; hundredths: number }
  >()
  for (const link of custodians) {
    const holding = held.get(yield* placeOf(link.code, link.holder))
    const hundredths =
      holding === undefined || holding.shares === 0
        ? 0
        : (holding.percentageHundredths * link.shares) / holding.shares
    const source = yield* nodeId("custodian", link.custodian)
    const target = yield* nodeId("holder", link.holder)
    const id = `${source}->${target}`
    stakes.set(id, {
      source,
      target,
      hundredths: (stakes.get(id)?.hundredths ?? 0) + hundredths,
    })
  }
  const links: Array<MapLink> = []
  for (const [, { source, target, hundredths }] of [...stakes].sort(
    ([a], [b]) => a.localeCompare(b)
  ))
    links.push(yield* linkOf(source, target, "5%", hundredths, "custodian"))
  return links
})

export interface GraphInput extends Stocks {
  readonly focus: GraphFocus
  readonly asOf: WibDate | undefined
  // The first hop in the side panel's order: a stock focus's holders, a
  // holder focus's stocks, a custodian focus's holdings through it.
  readonly holdings: ReadonlyArray<InvestorHarborLink>
  // In the side panel's order.
  readonly offList: ReadonlyArray<InvestorHarborOffList>
  readonly hops: ReadonlyArray<InvestorHarborLink>
  // A stock focus's ultimate beneficial owners.
  readonly owners: ReadonlyArray<MapOwner>
  // The stocks that report a holder focus, or those owners.
  readonly reported: ReadonlyArray<ReportedStock>
  // The custodians drawn but the focus, and their links.
  readonly custodians: ReadonlyArray<MapCustodian>
  readonly custodianLinks: ReadonlyArray<InvestorHarborCustodianLink>
}

// The focus's node.
const headOf = Effect.fnUntraced(function* (
  focus: GraphFocus,
  holdings: ReadonlyArray<InvestorHarborLink>,
  issuers: ReadonlyMap<StockCode, string>
) {
  const head: MapNode =
    focus.kind === "stock"
      ? {
          ...(yield* stockNode(focus.code, issuers)),
          issuerName: focus.issuerName,
        }
      : focus.kind === "holder"
        ? {
            ...(yield* holderNode(focus.key, focus.title)),
            origin: holdings[0]?.origin,
            investorType: holdings[0]?.investorType,
          }
        : yield* custodianNode({
            id: focus.id,
            broker: focus.broker,
            name: focus.title,
            shares: focus.holders.reduce((sum, { shares }) => sum + shares, 0),
            holders: focus.holders.length,
          })
  return {
    ...head,
    radius: FOCUS_RADIUS,
    focus: true,
    hop: 0,
    labelled: true,
  } satisfies MapNode as MapNode
})

// Which end of a holding each hop draws, by focus: a stock focus's first
// hop is holders and its second stocks, a holder focus's the other way,
// and a custodian focus's holders, then the stocks they hold through it.
const ENDS: Record<
  GraphFocus["kind"],
  { readonly near: "holder" | "stock"; readonly far: "holder" | "stock" }
> = {
  stock: { near: "holder", far: "stock" },
  holder: { near: "stock", far: "holder" },
  custodian: { near: "holder", far: "stock" },
}

// The focus and its hops: the first hop, each once at its largest holding,
// the Off list, then the hop beyond. A custodian focus's hop beyond is the
// stocks of its holdings, and the links its holdings.
const hopsGraph = Effect.fnUntraced(function* (
  head: MapNode,
  input: GraphInput
) {
  const { focus, holdings, offList, hops, issuers } = input
  const { near, far } = ENDS[focus.kind]
  const nodes: Array<MapNode> = [head]
  const links: Array<MapLink> = []
  if (focus.kind === "custodian") {
    const largest = yield* largestBy(holdings, near)
    for (const { key } of focus.holders) {
      const holding = largest.get(yield* nodeId("holder", key))
      if (holding !== undefined)
        nodes.push({
          ...(yield* heldNode(holding, near, input)),
          hop: 1,
          labelled: true,
        })
    }
  } else
    for (const holding of holdings) {
      nodes.push({
        ...(yield* heldNode(holding, near, input)),
        hop: 1,
        labelled: true,
      })
      links.push(yield* holdingLink(holding, focus.kind))
    }
  // A custodian's Off list is by holding: a holder drawn already, as still
  // holding through it or as left in another stock, is drawn once.
  const drawn = new Set(nodes.map(({ id }) => id))
  for (const left of offList) {
    const node = yield* offListNode(left, near, issuers)
    if (drawn.has(node.id)) continue
    drawn.add(node.id)
    nodes.push(node)
    // Off list: no longer a holding, so its link is drawn at 0%.
    links.push(yield* linkOf(head.id, node.id, left.band, 0, "off list"))
  }
  const beyond = yield* byPlace(focus.kind === "custodian" ? holdings : hops)
  nodes.push(...(yield* outerNodes(beyond, far, input)))
  for (const hop of beyond) links.push(yield* holdingLink(hop, near))
  return { nodes, links }
})

// An owner's rows by the node each is linked to: the holder it goes through,
// else its stock.
const rowsByEnd = Effect.fnUntraced(function* ({ rows }: MapOwner) {
  const ends = new Map<string, Array<OwnerRow>>()
  for (const row of rows) {
    const end =
      row.through === undefined
        ? yield* nodeId("stock", row.code)
        : yield* nodeId("holder", row.through.key)
    const known = ends.get(end)
    if (known === undefined) ends.set(end, [row])
    else known.push(row)
  }
  return ends
})

// `nodes` with the owners on them: a holder's node marked, and each other
// owner a node of its own, a satellite. One link an end, but none to a
// stock it holds, whose holding's link stays as it is.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const withOwners = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  owners: ReadonlyArray<MapOwner>
) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const links: Array<MapLink> = []
  for (const owner of owners) {
    const id = yield* nodeId("holder", owner.key)
    const known = byId.get(id) ?? {
      ...(yield* holderNode(owner.key, owner.name)),
      ownerOnly: true,
      labelled: true,
      refocus: yield* ownerFocus(owner),
    }
    byId.set(id, { ...known, owner: owner.rows })
    const holds =
      known.holding === undefined || known.offList
        ? undefined
        : yield* nodeId("stock", known.holding.code)
    for (const [end, rows] of yield* rowsByEnd(owner))
      if (end !== holds)
        links.push(yield* linkOf(id, end, undefined, 0, "owner", rows))
  }
  return { nodes: [...byId.values()], links }
})

// The ends of the holdings' links, as an owner's own link would have them.
const heldEnds = ({ links }: Pick<MapGraph, "links">) =>
  Effect.sync(
    () =>
      new Set(
        links.flatMap(({ kind, source, target }) =>
          kind === "holding"
            ? [`${source}->${target}`, `${target}->${source}`]
            : []
        )
      )
  )

// A holder focus's head, with the rows of every stock that reports it.
const reportedHead = (
  head: MapNode,
  { focus, reported, holdings, offList }: GraphInput
) =>
  Effect.succeed<MapNode>(
    focus.kind === "holder" && reported.length > 0
      ? {
          ...head,
          owner: reported.flatMap(({ owners }) =>
            owners.flatMap(({ rows }) => rows)
          ),
          ownerOnly: holdings.length === 0 && offList.length === 0,
        }
      : head
  )

// The node of a stock whose report names `owner` by `rows`: a new one of the
// hop beyond, past the owner nearest the focus.
const reportingNode = Effect.fnUntraced(function* (
  code: StockCode,
  known: MapNode | undefined,
  owner: MapNode,
  rows: ReadonlyArray<OwnerRow>,
  issuers: GraphInput["issuers"]
) {
  const hop: Hop = owner.hop < 2 ? 2 : 3
  const node =
    known === undefined
      ? {
          ...(yield* stockNode(code, issuers)),
          labelled: owner.focus,
          hop,
        }
      : known.hop === 3
        ? { ...known, hop }
        : known
  return {
    ...node,
    owner: owner.focus ? rows : node.owner,
  } satisfies MapNode as MapNode
})

// The graph with the stocks that report its owners, or the holder focus: one
// link an owner, but none to a stock it holds.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const withReported = Effect.fnUntraced(function* (
  graph: Pick<MapGraph, "nodes" | "links">,
  { reported, issuers }: GraphInput
) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const held = yield* heldEnds(graph)
  const links = [...graph.links]
  const pairs = reported.flatMap(({ code, owners }) =>
    owners.map((owner) => ({ code, ...owner }))
  )
  for (const { code, key, rows } of pairs) {
    const stock = yield* nodeId("stock", code)
    const holder = yield* nodeId("holder", key)
    const owner = byId.get(holder)
    if (owner === undefined) continue
    const known = byId.get(stock)
    byId.set(stock, yield* reportingNode(code, known, owner, rows, issuers))
    if (!held.has(`${holder}->${stock}`))
      links.push({
        ...(yield* linkOf(holder, stock, undefined, 0, "owner", rows)),
        // An Off list link's ends can be the same.
        id: `${holder}->${stock} owner`,
      })
  }
  return { nodes: [...byId.values()], links }
})

// The focus's own sized by their stakes' values, out of the largest of them,
// so a node's room on its ring, and so the layout's key, goes by the day's
// closes; one left, or with no value, small.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const sizedByValue = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>
) {
  const own = (node: MapNode) => node.hop === 1 && node.holding !== undefined
  const largest = nodes.reduce(
    (most, node) => (own(node) ? Math.max(most, node.value ?? 0) : most),
    0
  )
  const sized: Array<MapNode> = []
  for (const node of nodes)
    sized.push(
      own(node)
        ? {
            ...node,
            radius: yield* valueRadiusOf(
              node.offList ? undefined : node.value,
              largest
            ),
          }
        : node
    )
  return sized
})

export const graphOf = Effect.fnUntraced(function* (
  input: GraphInput
): Effect.fn.Return<MapGraph> {
  const head = yield* reportedHead(
    yield* headOf(input.focus, input.holdings, input.issuers),
    input
  )
  const hops = yield* hopsGraph(head, input)
  const owned = yield* withOwners(hops.nodes, input.owners)
  const { nodes, links } = yield* withReported(
    { nodes: owned.nodes, links: [...hops.links, ...owned.links] },
    input
  )
  // The custodians after the rest, by id: a stable order.
  for (const custodian of [...input.custodians].sort((a, b) =>
    a.id.localeCompare(b.id)
  ))
    nodes.push(yield* custodianNode(custodian))
  links.push(
    ...(yield* custodianLinksOf(input.custodianLinks, [
      ...input.holdings,
      ...input.hops,
    ]))
  )
  const of = input.focus.kind === "holder" ? input.focus.of : undefined
  return {
    key: `${head.id}${of === undefined ? "" : ` of ${of}`}@${input.asOf ?? ""}`,
    nodes: yield* sizedByValue(nodes),
    links,
  }
})

// Whether the page draws the map: only with a node but its focus, hidden or
// not, as the chip bar over the map shows them again. A search highlights only
// such a node (`pickOf` in lib/investor-harbor-find.ts), so a highlight always
// has a map to show it.
export const mapDrawn = (nodes: ReadonlyArray<{ readonly focus: boolean }>) =>
  Effect.succeed(nodes.some(({ focus }) => !focus))

// A custodian with a broker code is a broker, one without a custodian bank.
// An owner is an ultimate beneficial owner that is no holder (`ownerOnly`).
export type MapKind = "stock" | "holder" | "owner" | "broker" | "custodian bank"

export const mapKindOf = ({
  kind,
  inside,
  ownerOnly,
}: Pick<MapNode, "kind" | "inside" | "ownerOnly">) =>
  Effect.sync((): MapKind => {
    if (kind === "custodian")
      return inside === undefined ? "custodian bank" : "broker"
    return ownerOnly ? "owner" : kind
  })
