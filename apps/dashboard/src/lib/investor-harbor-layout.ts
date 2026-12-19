// Investor Harbor's layout (spec apinrdw/kumora#790, "Layout"; apinrdw/kumora#869),
// run in a web worker (components/investor-harbor/layout.worker.ts): the focus at
// the centre, its bands and its Off list each on a ring round it, and the hop
// beyond and the custodians each circling one of those. It goes by the graph's
// figures and ids alone, never by the order its nodes arrive in, so a reload of
// one focus and day gives the same picture.
// Decision: Investor Harbor's holders keep band rings and their satellites circle them
// (apps/dashboard/docs/adr/0162-investor-harbors-holders-keep-band-rings-and-their-satellites-circle-them.md)
import type { CanvasRect } from "@ui-sdk/core"
import { Effect, Order } from "effect"

// The rings drawn, from the centre out.
export type Ring = "5%" | "1%" | "off list"

// How far a node is from the focus: 0 the focus, 1 its own holdings and Off
// list, 2 the hop beyond, 3 a custodian.
export type Hop = 0 | 1 | 2 | 3

// What the layout needs of a node and a link.
export interface LayoutGraph {
  readonly nodes: ReadonlyArray<{
    readonly id: string
    readonly radius: number
    readonly hop: Hop
    readonly band: "5%" | "1%" | undefined
    readonly offList: boolean
    readonly stakeHundredths: number | undefined
  }>
  readonly links: ReadonlyArray<{
    readonly source: string
    readonly target: string
    readonly stakeHundredths: number
  }>
}

type LayoutNode = LayoutGraph["nodes"][number]

// What the layout of `graph` is laid out from, and its key: the same for
// two graphs only when they would lay out the same, so a reload of one
// picture keeps its layout and a graph that gained a node, or whose holder
// changed band or stake, is laid out again.
export const layoutInputOf = (graph: LayoutGraph) =>
  Effect.sync(() => {
    const input: LayoutGraph = {
      nodes: graph.nodes.map(
        ({ id, radius, hop, band, offList, stakeHundredths }) => ({
          id,
          radius,
          hop,
          band,
          offList,
          stakeHundredths,
        })
      ),
      links: graph.links.map(({ source, target, stakeHundredths }) => ({
        source,
        target,
        stakeHundredths,
      })),
    }
    return {
      input,
      // As lists: JSON leaves an undefined field out of an object.
      key: JSON.stringify([
        input.nodes.map(
          ({ id, radius, hop, band, offList, stakeHundredths }) => [
            id,
            radius,
            hop,
            band,
            offList,
            stakeHundredths,
          ]
        ),
        input.links.map(({ source, target, stakeHundredths }) => [
          source,
          target,
          stakeHundredths,
        ]),
      ]),
    }
  })

export interface Layout {
  readonly positions: Readonly<Record<string, { x: number; y: number }>>
  // The rings with a node on them, from the centre out, round (0, 0): a band
  // that would leave a hole in one ring is in several, one inside the other.
  // A stock's or a holder's band with no holder has an empty one, to say so.
  readonly rings: ReadonlyArray<{
    readonly ring: Ring
    readonly radius: number
    readonly empty?: true
  }>
  // The orbits its satellites circle a node on, each round its hub.
  readonly orbits: ReadonlyArray<{
    readonly hub: string
    readonly radius: number
  }>
}

const RINGS = ["5%", "1%", "off list"] as const

const TURN = 2 * Math.PI
const TOP = -TURN / 4
// How far out the first ring is from the focus at least, in layout units: room
// for the names under its dots.
const FIRST_AWAY = 150
// The gap between two holders' rooms on a ring, and between one ring's and
// the next's, in layout units.
const GAP = 22
// The room a holder with no satellites takes round its dot: its name's, but of
// the Off list's, which is shorter.
const ALONE = 40
const ALONE_OFF_LIST = 34
// Between a node's dot and its satellites', and between two satellites, in
// layout units.
const ORBIT_GAP = 30
const SATELLITE_GAP = 12
// The room a satellite takes along its orbit: a name's and a gap, under a
// holder's or a custodian's dot, or a stock's, whose code is printed inside it.
const NAMED_ROOM = 160
const CODE_ROOM = 54
// The least orbit of satellites with a name, and with none.
const NAMED_ORBIT = 76
const CODE_ORBIT = 66
// Beyond an orbit's dots, the room of their names, or of their dots alone.
const NAMED_EDGE = 30
const CODE_EDGE = 10
// A name in layout units, on a map fitted to a large frame: how wide and tall,
// and how far under its dot.
const NAME = { width: 136, height: 18, under: 14 }
// An orbit grown past this many times the least it could be is split in rows,
// one inside the other; and a ring, at about 20 holders alone.
const MOST_GROWN = 1.3
const RING_MOST_GROWN = 1.6
// Where the first of a node's satellites is, out of so many tries; and a node
// with more than so many satellites starts them straight out from the focus.
const TRIES = 48
const SEARCHED_UP_TO = 40
// Room beyond the outermost dots for their labels, in layout units.
const MARGIN = 40
// The gap every ring leaves at 12 o'clock for its name, in layout units along
// it, and the most of a turn it takes of a small ring.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
const LABEL_GAP = 240
const MOST_LABEL_GAP = 1.4
// An empty band's room either side of its ring.
const EMPTY_ROOM = 40

// In code-point order, whatever the browser's language.
const byId = Order.mapInput(
  Order.String,
  ({ id }: { readonly id: string }) => id
)
// The larger stake first, then by id.
const byStake = (a: LayoutNode, b: LayoutNode) =>
  (b.stakeHundredths ?? 0) - (a.stakeHundredths ?? 0) || byId(a, b)

// A node with a name under its dot: any but a stock, whose code is printed
// inside it.
const named = ({ id }: { readonly id: string }) => !id.startsWith("stock:")

// The ring drawn that a node is on: none for the focus, and for the
// satellites, which circle a node. A holding with no band is on the 5% ring.
export const ringOf = ({
  hop,
  band,
  offList,
}: Pick<LayoutNode, "hop" | "band" | "offList">) =>
  Effect.succeed<Ring | undefined>(
    hop !== 1 ? undefined : offList ? "off list" : (band ?? "5%")
  )

// What each node of the hop beyond and each custodian circles, its hub: the
// focus or one of the focus's own, at the other end of its heaviest link
// nearer the focus, or what that circles. Of links as heavy, as an ultimate
// beneficial owner's are, the one to the node of the larger stake, then by id:
// an owner circles the larger holder it is reported through, and the stock it
// owns directly.
export const hubsOf = (graph: LayoutGraph) =>
  Effect.sync(() => {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
    const best = new Map<string, { node: LayoutNode; weight: number }>()
    const offer = (child: LayoutNode, node: LayoutNode, weight: number) => {
      if (child.hop < 2 || node.hop >= child.hop) return
      const known = best.get(child.id)
      if (
        known === undefined ||
        weight > known.weight ||
        (weight === known.weight && byStake(node, known.node) < 0)
      )
        best.set(child.id, { node, weight })
    }
    for (const { source, target, stakeHundredths } of graph.links) {
      const one = nodes.get(source)
      const other = nodes.get(target)
      if (one === undefined || other === undefined) continue
      offer(one, other, stakeHundredths)
      offer(other, one, stakeHundredths)
    }
    const focus = graph.nodes.find(({ hop }) => hop === 0)
    const hubs = new Map<string, LayoutNode>()
    for (const node of graph.nodes) {
      if (node.hop < 2) continue
      // Each is nearer the focus than the one before.
      let at = best.get(node.id)?.node
      while (at !== undefined && at.hop >= 2) at = best.get(at.id)?.node
      const hub = at ?? focus
      if (hub !== undefined) hubs.set(node.id, hub)
    }
    return hubs
  })

const largestOf = (nodes: ReadonlyArray<{ readonly radius: number }>) =>
  nodes.reduce((most, { radius }) => Math.max(most, radius), 0)

// The least radius of a circle of `count` places, `gap` apart in a straight line.
const roomFor = (count: number, gap: number) =>
  count < 2 ? 0 : gap / (2 * Math.sin(Math.PI / count))

// A node's satellites, on orbits round it from the inside out, and how far
// from its centre they and their names reach.
interface Cluster {
  readonly orbits: ReadonlyArray<{
    readonly radius: number
    readonly nodes: ReadonlyArray<LayoutNode>
  }>
  readonly whole: number
}

type Orbit = Cluster["orbits"][number]

// A satellite's room along its orbit, where its dot takes no more.
const roomOf = (node: LayoutNode, apart: number) =>
  Math.max(apart, named(node) ? NAMED_ROOM : CODE_ROOM)

// The least orbit of `nodes`, `apart` from each other, from `least` out.
const orbitOf = (
  nodes: ReadonlyArray<LayoutNode>,
  apart: number,
  least: number
) =>
  Math.max(
    least,
    nodes.reduce((sum, node) => sum + roomOf(node, apart), 0) / TURN,
    roomFor(nodes.length, apart)
  )

// `nodes` in orbits from `first` out, each as full as its room allows.
const orbitRows = (
  nodes: ReadonlyArray<LayoutNode>,
  apart: number,
  first: number
) => {
  const orbits: Array<Orbit> = []
  let radius = first
  let row: Array<LayoutNode> = []
  let used = 0
  for (const node of nodes) {
    const room = roomOf(node, apart)
    if (row.length > 0 && used + room > TURN * radius) {
      orbits.push({ radius, nodes: row })
      radius += apart + (row.some(named) ? NAME.height + NAME.under : 0)
      row = []
      used = 0
    }
    row.push(node)
    used += room
  }
  orbits.push({ radius: orbitOf(row, apart, radius), nodes: row })
  return orbits
}

// The orbits of `hub`'s satellites: one, or as it would grow too large to fill,
// rows of them.
const clusterOf = (
  hub: LayoutNode,
  all: ReadonlyArray<LayoutNode>
): Cluster => {
  if (all.length === 0)
    return {
      orbits: [],
      whole: Math.max(hub.offList ? ALONE_OFF_LIST : ALONE, hub.radius + 8),
    }
  // The stocks together, so the names beside them are.
  const nodes = [...all].sort(
    (a, b) => Number(named(a)) - Number(named(b)) || byId(a, b)
  )
  const largest = largestOf(nodes)
  const apart = 2 * largest + SATELLITE_GAP
  const anyNamed = nodes.some(named)
  const first = Math.max(
    hub.radius + largest + ORBIT_GAP,
    anyNamed ? NAMED_ORBIT : CODE_ORBIT
  )
  const one = orbitOf(nodes, apart, first)
  const orbits =
    one <= first * MOST_GROWN
      ? [{ radius: one, nodes }]
      : orbitRows(nodes, apart, first)
  const last = orbits.at(-1)?.radius ?? 0
  return {
    orbits,
    whole: last + largest + (anyNamed ? NAMED_EDGE : CODE_EDGE),
  }
}

interface Dot {
  readonly x: number
  readonly y: number
  readonly of: LayoutNode
}

// How much the name under `one` lies over `other`: its dot, and its name.
const overlapOf = (one: Dot, other: Dot) => {
  const y = one.y + one.of.radius + NAME.under
  const wide = Math.abs(one.x - other.x)
  const reach = other.of.radius
  const overDot =
    wide < NAME.width / 2 + reach &&
    Math.abs(y - other.y) < NAME.height / 2 + reach
  const overName =
    named(other.of) &&
    wide < NAME.width &&
    Math.abs(y - other.y - reach - NAME.under) < NAME.height
  return (overDot ? 2 : 0) + (overName ? 1 : 0)
}

// How far a satellite at `dot` points back in, to the focus, from `out`.
const inwardOf = ({ x, y }: Dot, out: number) => {
  const inward = -Math.cos(Math.atan2(y, x) - out)
  return (inward > 0.94 ? 1.5 : 0) + 0.02 * (1 + inward)
}

// Where on its orbit the first of `hub`'s satellites is, pointing `out` from
// the focus: where the fewest names and dots lie over each other, and the way
// in to the focus is clearest.
const clearest = (hub: LayoutNode, { radius, nodes }: Orbit, out: number) => {
  const step = TURN / nodes.length
  const costOf = (start: number) => {
    const around = nodes.map((of, at) => ({
      x: radius * Math.cos(start + at * step),
      y: radius * Math.sin(start + at * step),
      of,
    }))
    const dots = [{ x: 0, y: 0, of: hub }, ...around]
    let cost = 0
    for (const one of dots.filter(({ of }) => named(of)))
      for (const other of dots) if (other !== one) cost += overlapOf(one, other)
    for (const dot of around) cost += inwardOf(dot, out)
    return cost
  }
  let best = { start: out, cost: Infinity }
  for (let at = 0; at < TRIES; at++) {
    const start = out + (at * step) / TRIES
    const cost = costOf(start)
    if (cost < best.cost - 1e-9) best = { start, cost }
  }
  return best.start
}

// The angle a ring of `radius` leaves at 12 o'clock for its name.
const labelGapOf = (radius: number) =>
  Math.min(MOST_LABEL_GAP, LABEL_GAP / Math.max(radius, 1))

// The least radius of a ring with room for nodes taking `sizes` round them
// beside its name's gap, the angle each takes on it, that gap, and the angle
// left over.
const spans = (sizes: ReadonlyArray<number>, least: number) => {
  let radius = Math.max(least, ...sizes.map((size) => size + GAP / 2))
  for (;;) {
    const each = sizes.map((size) => 2 * Math.asin((size + GAP / 2) / radius))
    const gap = labelGapOf(radius)
    const left = TURN - gap - each.reduce((sum, span) => sum + span, 0)
    if (left >= 0) return { radius, each, gap, left }
    radius *= 1.02
  }
}

interface Sized {
  readonly node: LayoutNode
  readonly size: number
}

const sizesOf = (some: ReadonlyArray<Sized>) => some.map(({ size }) => size)

// A ring's nodes in rows, the larger stakes inside, where one ring would grow
// past the least it could be by too much and leave a hole round the focus.
const rowsOf = (
  all: ReadonlyArray<Sized>,
  inside: number,
  floor: number
): ReadonlyArray<ReadonlyArray<Sized>> => {
  const least = (some: ReadonlyArray<Sized>, edge: number) =>
    Math.max(floor, edge + GAP + Math.max(...sizesOf(some)))
  const from = least(all, inside)
  if (spans(sizesOf(all), from).radius <= from * RING_MOST_GROWN) return [all]
  const rows: Array<ReadonlyArray<Sized>> = []
  let edge = inside
  let row: Array<Sized> = []
  for (const each of all) {
    const next = [...row, each]
    const radius = least(next, edge)
    if (
      row.length === 0 ||
      spans(sizesOf(next), radius).radius <= radius * 1.05
    ) {
      row = next
      continue
    }
    rows.push(row)
    edge =
      spans(sizesOf(row), least(row, edge)).radius + Math.max(...sizesOf(row))
    row = [each]
  }
  return [...rows, row]
}

// Each node's cluster, but a satellite's: its satellites round it.
const clustersOf = Effect.fnUntraced(function* (graph: LayoutGraph) {
  const hubs = yield* hubsOf(graph)
  const members = new Map<string, Array<LayoutNode>>()
  for (const node of graph.nodes) {
    const hub = hubs.get(node.id)
    if (hub === undefined) continue
    const all = members.get(hub.id)
    if (all === undefined) members.set(hub.id, [node])
    else all.push(node)
  }
  return new Map(
    graph.nodes
      .filter(({ hop }) => hop < 2)
      .map((node) => [node.id, clusterOf(node, members.get(node.id) ?? [])])
  )
})

// What is placed, as it is.
interface Placed {
  readonly positions: Record<string, { x: number; y: number }>
  readonly rings: Array<Layout["rings"][number]>
  readonly orbits: Array<Layout["orbits"][number]>
}

// `node` at (x, y), its satellites round it: from straight out from the
// focus, or where they lie clearest of each other's names.
const place = (
  placed: Placed,
  clusters: ReadonlyMap<string, Cluster>,
  node: LayoutNode,
  x: number,
  y: number
) => {
  placed.positions[node.id] = { x, y }
  const out = node.hop === 0 ? TOP : Math.atan2(y, x)
  const own = clusters.get(node.id)?.orbits ?? []
  for (const [row, orbit] of own.entries()) {
    const step = TURN / orbit.nodes.length
    const searched = own.length === 1 && orbit.nodes.length <= SEARCHED_UP_TO
    const start = searched ? clearest(node, orbit, out) : out + (row * step) / 2
    for (const [at, { id }] of orbit.nodes.entries())
      placed.positions[id] = {
        x: x + orbit.radius * Math.cos(start + at * step),
        y: y + orbit.radius * Math.sin(start + at * step),
      }
    placed.orbits.push({ hub: node.id, radius: orbit.radius })
  }
}

// One row of a ring at least `least` out: the largest just after the gap its
// name is in at 12 o'clock, the rest clockwise to the gap's other side, the
// room left between them, and a band's next row half a step on, so that its
// links don't lie behind the row inside's; one alone at 6 o'clock. Returns how
// far out it reaches.
const placeRow = (
  placed: Placed,
  clusters: ReadonlyMap<string, Cluster>,
  {
    ring,
    row,
    nth,
    least,
  }: {
    readonly ring: Ring
    readonly row: ReadonlyArray<Sized>
    readonly nth: number
    readonly least: number
  }
) => {
  const sizes = sizesOf(row)
  const largest = Math.max(...sizes)
  const { radius, each, gap, left } = spans(sizes, least + largest)
  // Between two nodes; a row past the first starts half of it on.
  const between =
    row.length === 1 ? 0 : left / (nth > 0 ? row.length : row.length - 1)
  let at =
    TOP +
    gap / 2 +
    (row.length === 1 ? (TURN - gap - (each[0] ?? 0)) / 2 : 0) +
    (nth > 0 ? between / 2 : 0)
  for (const [index, { node }] of row.entries()) {
    const span = each[index] ?? 0
    const turn = at + span / 2
    place(
      placed,
      clusters,
      node,
      radius * Math.cos(turn),
      radius * Math.sin(turn)
    )
    at += span + between
  }
  placed.rings.push({ ring, radius })
  return radius + largest
}

// A band's or the Off list's ring of `on`, in rows as it crowds, from `edge`
// out. Returns how far out it reaches.
const placeRing = (
  placed: Placed,
  clusters: ReadonlyMap<string, Cluster>,
  ring: Ring,
  on: ReadonlyArray<Sized>,
  edge: number
) => {
  // The first ring of all leaves the names round the focus room.
  const floor = placed.rings.length === 0 ? FIRST_AWAY : 0
  let reach = edge
  for (const [nth, row] of rowsOf(on, edge, floor).entries()) {
    const room =
      placed.rings.length === 0 ? floor - Math.max(...sizesOf(row)) : 0
    const least = Math.max(room, reach + GAP)
    reach = placeRow(placed, clusters, { ring, row, nth, least })
  }
  return reach
}

// An empty band's ring, from `edge` out. Returns how far out it reaches.
const placeEmpty = (placed: Placed, ring: Ring, edge: number) => {
  const radius = Math.max(
    placed.rings.length === 0 ? FIRST_AWAY : 0,
    edge + GAP + EMPTY_ROOM
  )
  placed.rings.push({ ring, radius, empty: true })
  return radius + EMPTY_ROOM
}

// Whether a band with no holder still has a ring: a stock's or a holder's,
// both bands its own, once one has a holding; a custodian's holders are of
// the 5% band alone.
const bandsKept = (
  focus: LayoutNode | undefined,
  on: ReadonlyMap<Ring, ReadonlyArray<Sized>>
) =>
  Effect.succeed(
    focus !== undefined &&
      !focus.id.startsWith("custodian:") &&
      (on.has("5%") || on.has("1%"))
  )

// The focus at the centre; its bands and its Off list each on a ring round it,
// by stake clockwise from the gap its name is in at the top; and each of those
// and the focus with its satellites round it (`hubsOf`), the hop beyond and the
// custodians.
export const investorHarborLayout = Effect.fnUntraced(function* (
  graph: LayoutGraph
) {
  const clusters = yield* clustersOf(graph)
  const placed: Placed = { positions: {}, rings: [], orbits: [] }
  let edge = 0
  for (const node of graph.nodes.filter(({ hop }) => hop === 0)) {
    place(placed, clusters, node, 0, 0)
    edge = Math.max(edge, clusters.get(node.id)?.whole ?? node.radius)
  }
  const on = new Map<Ring, Array<Sized>>()
  for (const node of [...graph.nodes].sort(byStake)) {
    const ring = yield* ringOf(node)
    if (ring === undefined) continue
    const size = clusters.get(node.id)?.whole ?? node.radius
    on.set(ring, [...(on.get(ring) ?? []), { node, size }])
  }
  const kept = yield* bandsKept(
    graph.nodes.find(({ hop }) => hop === 0),
    on
  )
  for (const ring of RINGS) {
    const nodes = on.get(ring)
    if (nodes !== undefined)
      edge = placeRing(placed, clusters, ring, nodes, edge)
    else if (kept && ring !== "off list") edge = placeEmpty(placed, ring, edge)
  }
  const { positions, rings, orbits } = placed
  for (const { id } of graph.nodes) positions[id] ??= { x: 0, y: 0 }
  return { positions, rings, orbits } satisfies Layout as Layout
})

// Where a band's annulus meets the next, as a part of the way between their
// rings; and the least room of the outermost beyond its ring, and of the
// innermost inside it, in layout units.
const BAND_EDGE = 0.5
const OUTER_ROOM = 60
const INNER_PART = 0.42

// Each band's annulus round `rings`, from the centre out: from its inner edge
// to its outer, in layout units.
// Decision: Investor Harbor's holders keep band rings and their satellites circle them
// (apps/dashboard/docs/adr/0162-investor-harbors-holders-keep-band-rings-and-their-satellites-circle-them.md)
export const annuliOf = (rings: ReadonlyArray<Layout["rings"][number]>) =>
  Effect.sync(() => {
    const bands: Array<{ ring: Ring; inside: number; outside: number }> = []
    for (const { ring, radius } of rings) {
      const band = bands.find((each) => each.ring === ring)
      if (band === undefined)
        bands.push({ ring, inside: radius, outside: radius })
      else {
        band.inside = Math.min(band.inside, radius)
        band.outside = Math.max(band.outside, radius)
      }
    }
    const edges = bands.map(({ inside }, at) => {
      const before = bands[at - 1]
      return before === undefined
        ? inside * INNER_PART
        : before.outside + (inside - before.outside) * BAND_EDGE
    })
    return bands.map(({ ring, inside, outside }, at) => {
      const inner = edges[at] ?? 0
      return {
        ring,
        inner,
        outer: edges[at + 1] ?? outside + Math.max(OUTER_ROOM, inside - inner),
      }
    })
  })

// What fit-to-view shows of `layout`: the nodes shown, each dot plus a
// margin for its label, and the rings they are on. A filter changes what is
// shown, never the layout, so the map refits without moving a node. A
// node in `moved`, where a drag has it, is there instead.
export const fitExtent = Effect.fnUntraced(function* (
  layout: Layout,
  nodes: ReadonlyArray<
    Pick<LayoutNode, "id" | "radius" | "hop" | "band" | "offList">
  >,
  moved: ReadonlyMap<
    string,
    { readonly x: number; readonly y: number }
  > = new Map()
) {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  const cover = (x: number, y: number, radius: number) => {
    x0 = Math.min(x0, x - radius)
    x1 = Math.max(x1, x + radius)
    y0 = Math.min(y0, y - radius)
    y1 = Math.max(y1, y + radius)
  }
  const shown = new Set<Ring>()
  for (const node of nodes) {
    const at = moved.get(node.id) ?? layout.positions[node.id]
    if (at === undefined) continue
    cover(at.x, at.y, node.radius)
    const ring = yield* ringOf(node)
    if (ring !== undefined) shown.add(ring)
  }
  // With no ring to go by, as with all but the focus hidden, the room of the
  // first: a dot alone would fill the frame.
  if (shown.size === 0) cover(0, 0, FIRST_AWAY)
  x0 -= MARGIN
  x1 += MARGIN
  y0 -= MARGIN
  y1 += MARGIN
  // The bands' annuli, to the outermost's edge: an empty band's ring is
  // shown with the other band.
  const banded = shown.has("5%") || shown.has("1%")
  const bands = yield* annuliOf(
    layout.rings.filter(
      ({ ring, empty }) => shown.has(ring) || (empty === true && banded)
    )
  )
  cover(0, 0, bands.at(-1)?.outer ?? 0)
  return {
    left: x0,
    top: y0,
    right: x1,
    bottom: y1,
  } satisfies CanvasRect as CanvasRect
})
