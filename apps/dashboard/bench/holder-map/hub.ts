// A synthetic hub for the Holder map bench. Real hubs' sizes are unmeasured,
// so this is the worst that reads alike: 40% of the nodes are the focus stock's
// holders, each labelled, the rest the other stocks they hold, whose codes are
// printed at any zoom; a fifth of the stocks have a second holder; a tenth of
// the holders are Off list.
import type { HolderMapView } from "@/lib/holder-map"
import type { MapLink, MapNode } from "@/lib/holder-map-graph"

type Focus = NonNullable<HolderMapView["focus"]>

const MOVES = ["unchanged", "up", "down", "new", "transfer"] as const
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
  focus: false,
  hop: 2,
  offList: false,
  move: undefined,
  labelled: false,
  refocus: undefined,
} satisfies Partial<MapNode>

// The hub of `size` nodes. The second shares every other holder and stock with
// the first, a stock of both under another holder, as a refocus does.
export function hub(size: number, which: 0 | 1): Focus {
  const holders = Math.round((size - 1) * 0.4)
  const stocks = size - 1 - holders
  // The same key in both hubs for every other one.
  const key = (at: number) => (at % 2 === 0 ? at : at + which * size)
  const focusCode = `FOC${which}`
  const focusId = `stock:${focusCode}`
  const holderId = (at: number) => `holder:HOLDER ${key(at)}`
  const stockId = (at: number) => `stock:${codeOf(key(at))}`
  const nodes: Array<MapNode> = [
    {
      ...REST,
      id: focusId,
      kind: "stock",
      name: focusCode,
      issuerName: `FOCUS ${which} Tbk`,
      label: focusCode,
      inside: focusCode,
      radius: 26,
      focus: true,
      hop: 0,
      labelled: true,
    },
  ]
  const links: Array<MapLink> = []
  for (let at = 0; at < holders; at++) {
    const offList = at % 10 === 9
    const stakeHundredths = 100 + ((at * 37) % 900)
    nodes.push({
      ...REST,
      id: holderId(at),
      kind: "holder",
      hop: 1,
      name: `HOLDER NUMBER ${key(at)} PT`,
      label: `HOLDER NUMBER ${key(at)}`,
      inside: "CP",
      band: at % 3 === 0 ? "5%" : "1%",
      origin: ORIGINS[at % 4],
      radius: 5 + (at % 9),
      stakeHundredths,
      labelled: true,
      offList,
    })
    links.push({
      id: `${focusId} ${holderId(at)}`,
      source: holderId(at),
      target: focusId,
      band: at % 3 === 0 ? "5%" : "1%",
      stakeHundredths,
      width: 0.5 + stakeHundredths / 400,
      move: offList ? "off list" : MOVES[at % MOVES.length],
    })
  }
  const hold = (holder: number, stock: number) =>
    links.push({
      id: `${stockId(stock)} ${holderId(holder)}`,
      source: holderId(holder),
      target: stockId(stock),
      band: "1%",
      stakeHundredths: 150,
      width: 1,
      move: MOVES[stock % MOVES.length],
    })
  for (let at = 0; at < stocks; at++) {
    const code = codeOf(key(at))
    nodes.push({
      ...REST,
      id: stockId(at),
      kind: "stock",
      name: code,
      issuerName: `ISSUER ${code} Tbk`,
      label: code,
      inside: code,
      radius: 8,
    })
    hold((at + which * 7) % holders, at)
    if (at % 5 === 0) hold((at * 13 + 5) % holders, at)
  }
  return {
    kind: "stock",
    title: focusCode,
    graph: { key: `${size} ${which}`, nodes, links },
    legend: [],
  } as unknown as Focus
}
