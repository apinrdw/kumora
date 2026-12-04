// A synthetic hub for the Investor Harbor bench. Real hubs' sizes are unmeasured, so
// this is the worst that reads alike: 40% of the nodes are the focus's own, on
// its bands' rings, the rest the hop beyond; a fifth of those are held twice,
// and a quarter circle the first of the focus's own, as from a holder of
// a hundred stocks; a tenth of the focus's own are Off list. Of a stock focus,
// the focus's own are holders, each labelled, and the hop beyond stocks, whose
// codes are printed at any zoom. Of a holder focus it is the other way round,
// so the hop beyond has names, shown up to 300 nodes.
import { Effect } from "effect"

import type { InvestorHarborView } from "@/lib/investor-harbor"
import { legendOf } from "@/lib/investor-harbor-filters"
import type { MapGraph, MapLink, MapNode } from "@/lib/investor-harbor-graph"

type Focus = NonNullable<InvestorHarborView["focus"]>

const ORIGINS = ["local", "foreign", "mixed", undefined] as const

const codeOf = (at: number) =>
  [17576, 676, 26, 1]
    .map((by) => String.fromCharCode(65 + (Math.floor(at / by) % 26)))
    .join("")

const REST = {
  issuerName: undefined,
  inside: undefined,
  band: undefined,
  origin: undefined,
  investorType: undefined,
  holding: undefined,
  stakeHundredths: undefined,
  shares: undefined,
  value: undefined,
  focus: false,
  hop: 2,
  offList: false,
  move: undefined,
  owner: undefined,
  ownerOnly: false,
  labelled: false,
  refocus: undefined,
} satisfies Partial<MapNode>

type HubFocus = "stock" | "holder"

// The hub of `size` nodes. The second shares every other node with the first, a
// node of the hop beyond of both under another, as a refocus does, but the
// large fan's. The bench (apps/e2e/bench/investor-harbor.bench.ts) knows the focus and
// the first of its own, which that fan hangs on, by their ids.
export function hub(size: number, which: 0 | 1, kind: HubFocus): Focus {
  const own = Math.round((size - 1) * 0.4)
  const beyond = size - 1 - own
  // The same key in both hubs for every other one.
  const key = (at: number) => (at % 2 === 0 ? at : at + which * size)
  const focusCode = `FOC${which}`
  const focusId = `${kind}:${focusCode}`
  const holder = (at: number) =>
    ({
      ...REST,
      id: `holder:HOLDER ${key(at)}`,
      kind: "holder",
      name: `HOLDER NUMBER ${key(at)} PT`,
      label: `HOLDER NUMBER ${key(at)}`,
      origin: ORIGINS[at % 4],
      radius: 18,
    }) satisfies MapNode as MapNode
  const stock = (at: number) => {
    const code = codeOf(key(at))
    return {
      ...REST,
      id: `stock:${code}`,
      kind: "stock",
      name: code,
      issuerName: `ISSUER ${code} Tbk`,
      label: code,
      inside: code,
      radius: 18,
    } satisfies MapNode as MapNode
  }
  const [near, far] = kind === "stock" ? [holder, stock] : [stock, holder]
  const nodes: Array<MapNode> = [
    {
      ...REST,
      id: focusId,
      kind,
      name: focusCode,
      issuerName: `FOCUS ${which} Tbk`,
      label: focusCode,
      inside: kind === "stock" ? focusCode : undefined,
      radius: 34,
      focus: true,
      hop: 0,
      labelled: true,
    },
  ]
  const links: Array<MapLink> = []
  for (let at = 0; at < own; at++) {
    const offList = at % 10 === 9
    const band = at % 3 === 0 ? "5%" : "1%"
    const stakeHundredths = (band === "5%" ? 500 : 100) + ((at * 37) % 400)
    const node = near(at)
    nodes.push({
      ...node,
      hop: 1,
      band,
      radius: 14 + (at % 9),
      stakeHundredths,
      labelled: true,
      offList,
    })
    links.push({
      id: `${focusId} ${node.id}`,
      source: node.id,
      target: focusId,
      band,
      stakeHundredths,
      width: 0.5 + stakeHundredths / 400,
      kind: offList ? "off list" : "holding",
      owner: undefined,
      holding: undefined,
    })
  }
  const hold = (by: number, at: number, stakeHundredths: number) =>
    links.push({
      id: `${far(at).id} ${near(by).id}`,
      source: near(by).id,
      target: far(at).id,
      band: "1%",
      stakeHundredths,
      width: 1,
      kind: "holding",
      owner: undefined,
      holding: undefined,
    })
  for (let at = 0; at < beyond; at++) {
    nodes.push(far(at))
    const by = at % 4 === 1 ? 0 : 1 + ((at + which * 7) % (own - 1))
    hold(by, at, 150)
    const also = 1 + ((at * 13 + 5) % (own - 1))
    if (at % 5 === 0 && also !== by) hold(also, at, 120)
  }
  const graph: MapGraph = { key: `${kind} ${size} ${which}`, nodes, links }
  return {
    kind,
    title: focusCode,
    graph,
    legend: Effect.runSync(legendOf(graph)),
  } as unknown as Focus
}
