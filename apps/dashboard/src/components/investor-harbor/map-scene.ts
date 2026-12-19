// What Investor Harbor draws: its nodes and links, placed, coloured and named,
// and their sizes in px at a zoom. `map-drawing.tsx` renders them and
// `map-paint.ts` places them.
import { Effect, Order } from "effect"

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
  hubsOf,
  type Layout,
  type Ring,
  ringOf,
} from "@/lib/investor-harbor-layout"
import { ownerRowText } from "@/lib/investor-harbor-owners"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { edgeDistance, type Shape } from "./map-shape"

// A dot prints its code inside only from this radius in px; a square, whose
// sides are inside it, from more.
const INSIDE_FROM = 10
const SQUARE_INSIDE_FROM = 16
// A stock of the hop beyond is never drawn smaller than this in px, the room
// its four-letter code takes at the 10 px it is printed in, so its code reads
// on a map fitted to view however many nodes it has (spec apinrdw/kumora#733,
// story 27). The focus's own are sized by value, and labelled beside.
const CODE_RADIUS = 16
// The focus's, whose code is printed larger.
const FOCUS_CODE_RADIUS = 22
// At rest, each ring labels up to so many of its largest stakes, at least so
// far apart along it in layout units, besides every holder that moved
// (apinrdw/kumora#893, "Labels").
const RING_LABELS = 8
const LABELS_APART = 120
// The satellites round a node selected are named up to so many.
const NAMED_TO = 40
// A label's type in px, at the scale a fit may give it: a name's lines, at
// least 12 px however small the scale, about how wide a letter of them is,
// and the stake under them (spec apinrdw/kumora#1053, "Map labels").
export const LABEL_TYPE = {
  name: 13,
  line: 16,
  letter: 8,
  stake: 12,
  least: 12,
} as const
// A name longer than so many letters wraps to two lines.
const WRAP_FROM = 16
// A link's narrowest, and a dashed one's always, in px.
const MIN_LINK_WIDTH = 0.5
const DASHED_WIDTH = 1
const OWNER_WIDTH = 2.5

// Of mixed or no known origin, neutral.
export const ORIGIN_COLOR: Record<
  NonNullable<MapNode["origin"]> | "unknown",
  string
> = {
  local: "var(--origin-local)",
  foreign: "var(--origin-foreign)",
  mixed: "var(--text-secondary)",
  unknown: "var(--text-muted)",
}
// A holder's is its origin's; the rest are neutral, told apart by shape.
export const KIND_COLOR: Record<Exclude<MapKind, "holder">, string> = {
  stock: "var(--text-secondary)",
  owner: "var(--text-primary)",
  broker: "var(--text-muted)",
  "custodian bank": "var(--text-muted)",
}
export const OFF_LIST_COLOR = "var(--semantic-neutral)"
export const KIND_SHAPE = {
  stock: "square",
  holder: "circle",
  owner: "triangle",
  broker: "diamond",
  "custodian bank": "diamond",
} as const satisfies Record<MapKind, Shape>
export const LINK_COLOR = "var(--semantic-neutral)"
// What the map is drawn on.
export const GROUND = "var(--bg-canvas)"
// Each band's annulus round its ring.
const BAND_FILL: Record<Ring, string> = {
  "5%": "var(--harbor-band-5)",
  "1%": "var(--harbor-band-1)",
  "off list": "var(--harbor-band-off)",
}

// A holder move's mark on its dot: green up, red down, Transfer neutral, each
// with a glyph of its own (map-drawing.tsx), so color is never the only cue.
export type MoveMark = "new" | "up" | "down" | "transfer" | "off list"
export const MARK_COLOR: Record<MoveMark, string> = {
  new: "var(--semantic-up)",
  up: "var(--semantic-up)",
  down: "var(--semantic-down)",
  "off list": "var(--semantic-down)",
  transfer: "var(--semantic-neutral)",
}
const MARK_OF: Record<NodeMove["kind"], MoveMark | undefined> = {
  new: "new",
  up: "up",
  "up into 5%": "up",
  down: "down",
  "down out of 5%": "down",
  transfer: "transfer",
  "off list": "off list",
  unchanged: undefined,
}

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
      ? `held by ${node.holding.name}`
      : `of ${node.holding.code}`
  const stake = `${yield* percentOf(node.stakeHundredths)} ${of}${node.offList ? " last" : ""}`
  // A stake with no close that day has no value, said so; one left none.
  if (node.offList) return stake
  return `${stake} · ${node.value === undefined ? "—" : yield* rupiah(node.value)}`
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
  // How many of the focus's own share a satellite, where they are several, so
  // that it doesn't read as what it circles' alone: printed by its dot.
  readonly shares?: number
  // What the dot prints inside.
  readonly code: string | undefined
  // Its name, whole, and as its label prints it: in at most two lines, with
  // the stake of the focus's own under them.
  readonly label: string
  readonly lines: ReadonlyArray<string>
  readonly stake?: string
  // At rest: the focus, a ring's largest stakes and every holder that moved
  // (`labelledOf`). Any is while it is active or searched.
  readonly labelled: boolean
  // Its holder move's mark, of the focus's own.
  readonly move?: MoveMark
  // Of the hop beyond or a custodian, circling `hangs`: shown with what it
  // circles (map-emphasis.ts), and named then where they are few.
  readonly satellite?: true
  readonly named?: true
  // Drawn only round the node emphasised (`drawnGraph`).
  readonly dormant?: true
  readonly focus: boolean
  // Whether a click on it may refocus the map.
  readonly opens: boolean
  // The node it hangs on: what it circles, or while that is hidden the
  // focus, which hangs on none.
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
  // Its opacity as an end is emphasised, where it is no more than some.
  readonly raised?: number
  readonly dashed: boolean
  // An ultimate beneficial owner's, dotted in its colour: no stake.
  readonly owner?: boolean
}

// A ring as drawn, round (0, 0) or a satellites' orbit round its hub: its
// place is its top, in layout units. A band's annulus is a disc filled with
// its colour, under the next band's in: the last, the hole round the focus.
export interface SceneRing {
  readonly id: string
  readonly x: 0
  readonly y: number
  // An orbit's hub, unless the focus: it is round where that is drawn.
  readonly around?: string
  readonly orbit?: true
  readonly fill?: string
  // Its name on a pill in the gap at its top, and an empty band's note.
  readonly label: string
  readonly note?: string
}

export interface Scene {
  // In the order painted: the bands' annuli from the outside in, then the
  // rings from the centre out, then the orbits.
  readonly rings: ReadonlyArray<SceneRing>
  readonly nodes: ReadonlyArray<SceneNode>
  // In the order painted.
  readonly links: ReadonlyArray<SceneLink>
  // The nodes drawn only round the node emphasised, by id.
  readonly dormant?: ReadonlySet<string>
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

// A custodian bank is outlined, to tell it from a broker of the same shape;
// no custodian is in a band.
const lookOf = (node: MapNode, kind: MapKind) =>
  Effect.succeed<DotLook>(
    node.offList
      ? "off list"
      : node.band === "1%" || kind === "custodian bank"
        ? "outlined"
        : "filled"
  )

// A node's dot but for its size.
export const dotOf = Effect.fnUntraced(function* (node: MapNode) {
  const kind = yield* mapKindOf(node)
  return {
    shape: KIND_SHAPE[kind],
    look: yield* lookOf(node, kind),
    color: yield* colorOf(node, kind),
    ...(kind === "holder" && node.owner !== undefined ? { mark: true } : {}),
  }
})

// What each satellite circles (`hubsOf`).
type Hubs = Effect.Success<ReturnType<typeof hubsOf>>

// A link's opacity at rest, and its place in the order painted, the faintest
// first: none of a spoke from the focus, the Off list's or a satellite's to
// another than what it circles, which show as an end is emphasised
// (map-emphasis.ts); a satellite's to what it circles and an owner's, drawn
// as they are.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const strokeOf = (
  { kind, source, target }: MapLink,
  focus: string | undefined,
  hubs: Hubs
) =>
  Effect.sync(() => {
    if (kind === "off list") return { opacity: 0, raised: 0.6, order: 1 }
    // Dotted, which a fainter stroke would lose.
    if (kind === "owner") return { opacity: 0.75, order: 2 }
    if (source === focus || target === focus) return { opacity: 0, order: 3 }
    const circled =
      hubs.get(source)?.id === target || hubs.get(target)?.id === source
    return circled ? { opacity: 0.48, order: 2 } : { opacity: 0, order: 0 }
  })

const RING_LABEL: Record<Ring, string> = {
  ...BAND_TITLE,
  "off list": MOVE_LABEL["off list"],
}

// Where a band's annulus meets the next, as a part of the way between their
// rings; and the least room of the outermost beyond its ring, and of the
// innermost inside it, in layout units.
const BAND_EDGE = 0.5
const OUTER_ROOM = 60
const INNER_PART = 0.42

// The orbits of the hubs drawn that a satellite drawn circles: round the
// focus where they are its own, which moves alone.
// Decision: Investor Harbor's holders keep band rings and their satellites circle them
// (apps/dashboard/docs/adr/0162-investor-harbors-holders-keep-band-rings-and-their-satellites-circle-them.md)
const orbitsOf = (
  { orbits }: Layout,
  hubs: Hubs,
  dots: ReadonlyMap<string, SceneNode>
) =>
  Effect.sync(() => {
    // Of a satellite drawn for all: one drawn on demand has none.
    const circled = new Set<string>()
    for (const [id, dot] of dots) {
      const hub = hubs.get(id)?.id
      if (hub !== undefined && !dot.dormant) circled.add(hub)
    }
    const nth = new Map<string, number>()
    return orbits.flatMap(({ hub, radius }): ReadonlyArray<SceneRing> => {
      const dot = dots.get(hub)
      if (dot === undefined || !circled.has(hub)) return []
      const at = nth.get(hub) ?? 0
      nth.set(hub, at + 1)
      return [
        {
          id: `orbit ${hub} ${at}`,
          x: 0,
          y: -radius,
          label: "",
          orbit: true,
          ...(dot.focus ? {} : { around: hub }),
        },
      ]
    })
  })

// A band's name on its pill: its title, how many are on it, and on a stock
// focus the % they hold.
const ringLabel = Effect.fnUntraced(function* (
  ring: Ring,
  on: ReadonlyArray<MapNode>,
  stock: boolean
) {
  const parts = [RING_LABEL[ring].toUpperCase(), `${on.length}`]
  if (stock && ring !== "off list")
    parts.push(
      yield* percentOf(
        on.reduce((sum, node) => sum + (node.stakeHundredths ?? 0), 0)
      )
    )
  return parts.join(" · ")
})

// The bands' annuli round the rings drawn, `rows` of each band from the
// centre out: from the outside in, each a disc under the next, then the hole
// round the focus.
const annuliOf = (
  bands: ReadonlyArray<{ readonly ring: Ring; readonly rows: Array<number> }>
) =>
  Effect.sync(() => {
    const spans = bands.map(({ ring, rows }) => ({
      ring,
      inside: Math.min(...rows),
      outside: Math.max(...rows),
    }))
    const edges = spans.map(({ inside }, at) => {
      const before = spans[at - 1]
      return before === undefined
        ? inside * INNER_PART
        : before.outside + (inside - before.outside) * BAND_EDGE
    })
    const last = spans.at(-1)
    const lastEdge = edges.at(-1) ?? 0
    if (last === undefined) return []
    const outside = [
      ...edges.slice(1),
      last.outside + Math.max(OUTER_ROOM, last.inside - lastEdge),
    ]
    const discs = spans.map(({ ring }, at): SceneRing => ({
      id: `band ${ring}`,
      x: 0,
      y: -(outside[at] ?? 0),
      fill: BAND_FILL[ring],
      label: "",
    }))
    return [
      ...discs.reverse(),
      {
        id: "band hole",
        x: 0,
        y: -(edges[0] ?? 0),
        fill: GROUND,
        label: "",
      } satisfies SceneRing,
    ]
  })

// The nodes on each ring, and the rings with one of them drawn.
const onRings = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  dots: ReadonlyMap<string, SceneNode>
) {
  const on = new Map<Ring, Array<MapNode>>()
  const drawn = new Set<Ring>()
  for (const node of nodes) {
    const ring = yield* ringOf(node)
    if (ring === undefined) continue
    on.set(ring, [...(on.get(ring) ?? []), node])
    if (dots.has(node.id)) drawn.add(ring)
  }
  return { on, drawn }
})

// The layout's rings that one of `nodes` drawn is on, and the bands' empty
// rings with the other band's: each band's annulus, then its rings, its name
// on its first, then the orbits.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const ringsOf = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  layout: Layout,
  dots: ReadonlyMap<string, SceneNode>,
  hubs: Hubs
) {
  const { on, drawn } = yield* onRings(nodes, dots)
  const banded = drawn.has("5%") || drawn.has("1%")
  const stock = nodes.some(({ focus, kind }) => focus && kind === "stock")
  const rings: Array<SceneRing> = []
  const bands: Array<{ ring: Ring; rows: Array<number> }> = []
  const shown = layout.rings.filter(
    ({ ring, empty }) => drawn.has(ring) || (empty && banded)
  )
  for (const { ring, radius, empty } of shown) {
    const band = bands.find((each) => each.ring === ring)
    const rows = band?.rows.push(radius) ?? 0
    if (band === undefined) bands.push({ ring, rows: [radius] })
    rings.push({
      id: rows === 0 ? `ring ${ring}` : `ring ${ring} ${rows - 1}`,
      x: 0,
      y: -radius,
      label:
        rows === 0 ? yield* ringLabel(ring, on.get(ring) ?? [], stock) : "",
      ...(empty ? { note: "No holder in this band" } : {}),
    })
  }
  return [
    ...(yield* annuliOf(bands)),
    ...rings,
    ...(yield* orbitsOf(layout, hubs, dots)),
  ]
})

// The node of `shown` that each of `nodes` hangs on.
const hangsOf = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  shown: ReadonlyArray<MapNode>,
  hubs: Hubs
) {
  const ids = new Set(shown.map(({ id }) => id))
  const focus = nodes.find((node) => node.focus)?.id
  const hangs = new Map<string, string | undefined>()
  for (const { id, focus: none } of nodes) {
    // A hub is the focus or one of its own, which hangs on the focus.
    const hub = hubs.get(id)?.id
    const parent = hub !== undefined && ids.has(hub) ? hub : undefined
    hangs.set(id, none ? undefined : (parent ?? focus))
  }
  return { focus, hangs }
})

// The focus's own drawn that each satellite drawn is held by or holds, or
// holds for as a custodian, where they are more than one: what it circles
// is one of them.
const sharersOf = (
  shown: ReadonlyArray<MapNode>,
  links: ReadonlyArray<MapLink>
) =>
  Effect.sync(() => {
    const nodes = new Map(shown.map((node) => [node.id, node]))
    const ends = new Map<string, Set<MapNode>>()
    // A satellite's end that is one of the focus's own.
    const add = (one: string, other: string) => {
      const satellite = nodes.get(one)
      const end = nodes.get(other)
      if (satellite === undefined || end === undefined) return
      if (satellite.hop < 2 || end.hop !== 1) return
      ends.set(one, (ends.get(one) ?? new Set()).add(end))
    }
    for (const { kind, source, target } of links)
      if (kind === "holding" || kind === "custodian") {
        add(source, target)
        add(target, source)
      }
    const byName = Order.mapInput(Order.String, ({ name }: MapNode) => name)
    return new Map(
      [...ends]
        .filter(([, all]) => all.size > 1)
        .map(([id, all]) => [id, [...all].sort(byName)] as const)
    )
  })

// A satellite's tooltip line where several of the focus's own share it: a
// stock's holders, a holder's stocks, a custodian's holders.
const sharedLine = (node: MapNode, sharers: ReadonlyArray<MapNode>) =>
  Effect.sync(() => {
    const names = sharers.map(({ name }) => name).join(", ")
    return node.kind === "stock"
      ? `Held here by ${names}`
      : node.kind === "custodian"
        ? `Holds for ${names}`
        : `Holds ${names}`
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

// A name in at most two lines: one where it is short, else split between
// two words where its longer line is shortest. A name is never cut.
const linesOf = (name: string): ReadonlyArray<string> => {
  const words = name.split(/\s+/)
  if (name.length <= WRAP_FROM || words.length < 2) return [name]
  let best: [string, string] = [name, ""]
  for (let at = 1; at < words.length; at++) {
    const split: [string, string] = [
      words.slice(0, at).join(" "),
      words.slice(at).join(" "),
    ]
    if (
      best[1] === "" ||
      Math.max(split[0].length, split[1].length) <
        Math.max(best[0].length, best[1].length)
    )
      best = split
  }
  return best
}

// What a node's label names: a holder focus's stock by its code and issuer.
const labelText = (node: MapNode) =>
  node.kind === "stock" && node.hop === 1 && node.issuerName !== undefined
    ? `${node.name} ${node.issuerName}`
    : node.label

// The stake under a label: one of the focus's own, a custodian focus's with
// the stock it is of.
const stakeLine = Effect.fnUntraced(function* (
  node: MapNode,
  custodian: boolean
) {
  if (node.hop !== 1 || node.stakeHundredths === undefined) return undefined
  const stake = yield* percentOf(node.stakeHundredths)
  return custodian && node.holding !== undefined
    ? `${node.holding.code} · ${stake}`
    : stake
})

// About how far a label reaches at `scale`, in px: half its widest line's
// width, and from its first line's middle to its last's (map-fit.ts).
export const labelReach = (
  { lines, stake }: Pick<SceneNode, "lines" | "stake">,
  scale = 1
) => {
  const size = (px: number) => Math.max(LABEL_TYPE.least, px * scale)
  const letter = (LABEL_TYPE.letter * size(LABEL_TYPE.name)) / LABEL_TYPE.name
  const widest = Math.max(
    ...lines.map((line) => line.length * letter),
    (stake?.length ?? 0) * letter
  )
  const step = (LABEL_TYPE.line * size(LABEL_TYPE.name)) / LABEL_TYPE.name
  return {
    half: widest / 2,
    below: (lines.length - 1 + (stake === undefined ? 0 : 1)) * step,
  }
}

// A node's least radius in px: the focus's, a stock's code's, and a stock's
// of the hop beyond, whose code is all it shows.
const minRadiusOf = (node: MapNode, kind: MapKind) =>
  Effect.succeed(
    kind !== "stock"
      ? 0
      : node.focus
        ? FOCUS_CODE_RADIUS
        : node.hop >= 2
          ? CODE_RADIUS
          : 0
  )

// A node as drawn at `at`, with what it hangs on and, where they are
// several, the focus's own that share it.
const sceneNodeOf = Effect.fnUntraced(function* (
  node: MapNode,
  at: { readonly x: number; readonly y: number },
  {
    hangs,
    sharers,
    labelled,
    named,
    dormant,
    custodian,
  }: {
    readonly hangs: string | undefined
    readonly sharers: ReadonlyArray<MapNode> | undefined
    readonly labelled: boolean
    readonly named: boolean
    readonly dormant: boolean
    readonly custodian: boolean
  }
) {
  const kind = yield* mapKindOf(node)
  const line = sharers && (yield* sharedLine(node, sharers))
  const text = yield* tooltipText(node)
  const move =
    node.hop === 1 ? MARK_OF[node.move?.kind ?? "unchanged"] : undefined
  const label = labelText(node)
  const stake = yield* stakeLine(node, custodian)
  return {
    id: node.id,
    x: at.x,
    y: at.y,
    radius: node.radius,
    minRadius: yield* minRadiusOf(node, kind),
    ...(yield* dotOf(node)),
    code: node.inside,
    label,
    lines: linesOf(label),
    ...(stake === undefined ? {} : { stake }),
    ...(sharers === undefined ? {} : { shares: sharers.length }),
    labelled,
    ...(move === undefined ? {} : { move }),
    ...(node.hop >= 2 ? { satellite: true } : {}),
    ...(named ? { named: true } : {}),
    ...(dormant ? { dormant: true } : {}),
    focus: node.focus,
    opens: node.refocus !== undefined,
    hangs,
    text: line === undefined ? text : `${text}\n${line}`,
  } satisfies SceneNode as SceneNode
})

// The focus's own labelled at rest: on each ring, up to `RING_LABELS` of the
// largest stakes, each at least `LABELS_APART` along it from those before,
// and every one that moved.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
export const labelledOf = Effect.fnUntraced(function* (
  nodes: ReadonlyArray<MapNode>,
  { positions }: Pick<Layout, "positions">
) {
  const labelled = new Set<string>()
  const { on } = yield* onRings(nodes, new Map())
  for (const node of nodes) {
    const moved = MARK_OF[node.move?.kind ?? "unchanged"] !== undefined
    if (node.focus || (moved && (yield* ringOf(node)) !== undefined))
      labelled.add(node.id)
  }
  for (const ring of on.values())
    for (const id of yield* largestApart(ring, positions)) labelled.add(id)
  return labelled as ReadonlySet<string>
})

// Of the nodes on one ring, up to `RING_LABELS` of the largest stakes, each
// at least `LABELS_APART` along it from those before.
const largestApart = (
  on: ReadonlyArray<MapNode>,
  positions: Layout["positions"]
) =>
  Effect.sync(() => {
    const turnOf = ({ x, y }: { readonly x: number; readonly y: number }) =>
      Math.atan2(x, -y)
    const largest = [...on].sort(
      (a, b) =>
        (b.stakeHundredths ?? 0) - (a.stakeHundredths ?? 0) ||
        (a.id < b.id ? -1 : 1)
    )
    const taken: Array<{ readonly id: string; readonly x: number; y: number }> =
      []
    for (const { id } of largest) {
      const at = positions[id]
      if (taken.length >= RING_LABELS || at === undefined) continue
      const away = Math.hypot(at.x, at.y)
      const clear = taken.every((other) => {
        const by = Math.abs(turnOf(at) - turnOf(other))
        return Math.min(by, 2 * Math.PI - by) * away >= LABELS_APART
      })
      if (clear) taken.push({ id, ...at })
    }
    return taken.map(({ id }) => id)
  })

// The satellites named as they are shown: those of a hub with few.
const namedOf = (shown: ReadonlyArray<MapNode>, hubs: Hubs) =>
  Effect.sync(() => {
    const counts = new Map<string, number>()
    for (const { id } of shown) {
      const hub = hubs.get(id)?.id
      if (hub !== undefined) counts.set(hub, (counts.get(hub) ?? 0) + 1)
    }
    return (id: string) => {
      const hub = hubs.get(id)?.id
      return hub !== undefined && (counts.get(hub) ?? 0) <= NAMED_TO
    }
  })

// What is drawn of `graph`: what is `shown` of it (`drawnGraph`), of which
// the `dormant` only round the node emphasised.
export const mapScene = Effect.fnUntraced(function* (
  graph: MapGraph,
  layout: Layout,
  {
    nodes: nodesShown,
    links: linksShown,
    dormant = new Set(),
  }: Pick<MapGraph, "nodes" | "links"> & {
    readonly dormant?: ReadonlySet<string>
  }
) {
  const shown = nodesShown.filter(({ id }) => layout.positions[id])
  const hubs = yield* hubsOf(graph)
  const { focus, hangs } = yield* hangsOf(graph.nodes, shown, hubs)
  const sharers = yield* sharersOf(shown, linksShown)
  const labelled = yield* labelledOf(shown, layout)
  const named = yield* namedOf(shown, hubs)
  const custodian = graph.nodes.some(
    (node) => node.focus && node.kind === "custodian"
  )
  const nodes: Array<SceneNode> = []
  for (const node of shown) {
    const at = layout.positions[node.id]
    if (at === undefined) continue
    nodes.push(
      yield* sceneNodeOf(node, at, {
        hangs: hangs.get(node.id),
        sharers: sharers.get(node.id),
        labelled: labelled.has(node.id),
        named: node.hop >= 2 && named(node.id),
        dormant: dormant.has(node.id),
        custodian,
      })
    )
  }
  const drawn = new Map(nodes.map((node) => [node.id, node]))
  const rings = yield* ringsOf(graph.nodes, layout, drawn, hubs)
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
      ...(yield* strokeOf(link, focus, hubs)),
    })
  }
  links.sort((a, b) => a.order - b.order)
  const hidden = yield* hiddenOf(
    graph.nodes.filter(({ id }) => !drawn.has(id)),
    layout,
    hangs
  )
  return {
    rings,
    nodes,
    links,
    hidden,
    dormant: new Set(
      nodes.flatMap(({ id, dormant: none }) => (none ? [id] : []))
    ),
  } satisfies Scene as Scene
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

// A link's width in px at `zoom`: an owner's dots as wide as reads.
export const linkWidth = (
  { width, dashed, owner }: Pick<SceneLink, "width" | "dashed" | "owner">,
  zoom: number
) =>
  owner
    ? OWNER_WIDTH
    : dashed
      ? DASHED_WIDTH
      : Math.max(MIN_LINK_WIDTH, width * zoom)

// Whether the dot is big enough at `zoom` to print its code inside.
export const codePrinted = (
  node: Pick<SceneNode, "code" | "radius" | "minRadius" | "shape">,
  zoom: number
) =>
  node.code !== undefined &&
  dotRadius(node, zoom) >=
    (node.shape === "square" ? SQUARE_INSIDE_FROM : INSIDE_FROM)

// How far the node's label is shown under its dot, from 0 to 1: a labelled
// node's always, another's as far as it is the active, and a satellite named
// as far as what it circles is selected (`named`, map-emphasis.ts). A stock whose
// code is printed inside needs no label, but the node a search picked is
// labelled whatever it prints, to be found.
export const labelOpacity = (
  node: Pick<
    SceneNode,
    "code" | "label" | "labelled" | "named" | "radius" | "minRadius" | "shape"
  >,
  zoom: number,
  {
    active,
    searched,
    named = 0,
  }: {
    readonly active: number
    readonly searched: number
    readonly named?: number
  }
) =>
  node.label === node.code && codePrinted(node, zoom)
    ? searched
    : node.labelled
      ? 1
      : Math.max(active, searched, node.named ? named : 0)
