// Investor Harbor's layout (spec apinrdw/kumora#790, "Layout"), run in a web
// worker (components/investor-harbor/layout.worker.ts): the focus at the centre, its
// bands and its Off list each on a ring round it, and the hop beyond and the
// custodians fanned out on one ring outside them all. It goes by the graph's
// figures and ids alone, never by the order its nodes arrive in, so a reload of
// one focus and day gives the same picture.
// Decision: Investor Harbor is laid out on band rings, by figures and ids alone
// (apps/dashboard/docs/adr/0148-investor-harbor-is-laid-out-on-band-rings-by-figures-and-ids-alone.md)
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
  // The rings with a node on them, from the centre out, round (0, 0).
  readonly rings: ReadonlyArray<{
    readonly ring: Ring
    readonly radius: number
  }>
}

const RINGS = ["5%", "1%", "off list"] as const

// The gap between two dots of a ring, between two of the outer ring, and
// between the dots of one ring and those of the next, in layout units: the
// least, for dots too large for the room below.
const DOT_GAP = 12
const OUTER_GAP = 64
const RING_GAP = 40
// How far out a ring is from the one inside it, or the first from the focus, and
// how far apart two of its dots are, in layout units: room for the names under
// the dots, but of the Off list's, which the owner's prototype leaves none.
const FIRST_AWAY = 150
const ROOM: Record<Ring, { readonly away: number; readonly apart: number }> = {
  "5%": { away: FIRST_AWAY, apart: 110 },
  "1%": { away: 150, apart: 92 },
  "off list": { away: 80, apart: 0 },
}
const OUTER_AWAY = 110
// How far apart two of the outer ring are at least, by its radius. Its stocks
// are drawn no smaller than their codes, however far out the map is zoomed
// (map-scene.ts), and the larger the ring the further out a fit is: so spaced,
// none touch up to 460 nodes of the bench's hub (bench/investor-harbor/hub.ts) fitted
// to a desktop's 950 by 840 px, 200 at 700 by 660 and 90 at 390 by 480.
const OUTER_SPACING = 0.09
// Room beyond the outermost dots for their labels, in layout units.
const MARGIN = 40

const TURN = 2 * Math.PI
const TOP = -TURN / 4
// Each ring starts a little further round than the one inside it, by up to a
// part of a step and no more than an angle: the largest stakes' links would
// else lie one behind the other.
const STARTS: Record<Ring, { readonly step: number; readonly most: number }> = {
  "5%": { step: 0, most: 0 },
  "1%": { step: 1 / 2, most: TURN / 24 },
  "off list": { step: 1 / 4, most: TURN / 24 },
}

// In code-point order, whatever the browser's language.
const byId = Order.mapInput(
  Order.String,
  ({ id }: { readonly id: string }) => id
)

// The ring drawn that a node is on: none for the focus, and for the hop beyond
// and the custodians, whose ring isn't drawn. A holding with no band is on the
// 5% ring.
export const ringOf = ({
  hop,
  band,
  offList,
}: Pick<LayoutNode, "hop" | "band" | "offList">) =>
  Effect.succeed<Ring | undefined>(
    hop !== 1 ? undefined : offList ? "off list" : (band ?? "5%")
  )

const largestOf = (nodes: ReadonlyArray<{ readonly radius: number }>) =>
  Effect.sync(() =>
    nodes.reduce((most, { radius }) => Math.max(most, radius), 0)
  )

// The least radius of a ring of `count` places, `gap` apart in a straight line.
const roomFor = (count: number, gap: number) =>
  Effect.succeed(count < 2 ? 0 : gap / (2 * Math.sin(Math.PI / count)))

// The bands' and the Off list's rings, the last one's radius, and the radius all
// of it is within.
const placeRings = Effect.fnUntraced(function* (graph: LayoutGraph) {
  const on = new Map<Ring, Array<LayoutNode>>()
  for (const node of graph.nodes) {
    const ring = yield* ringOf(node)
    if (ring !== undefined) on.set(ring, [...(on.get(ring) ?? []), node])
  }
  const angles = new Map<string, number>()
  const aways = new Map<string, number>()
  const rings: Array<Layout["rings"][number]> = []
  let edge = yield* largestOf(graph.nodes.filter(({ hop }) => hop === 0))
  let last: number | undefined
  for (const ring of RINGS) {
    const nodes = on.get(ring)
    if (nodes === undefined) continue
    const largest = yield* largestOf(nodes)
    const { away, apart } = ROOM[ring]
    const radius = Math.max(
      last === undefined ? FIRST_AWAY : last + away,
      edge + RING_GAP + largest,
      yield* roomFor(nodes.length, Math.max(apart, 2 * largest + DOT_GAP))
    )
    last = radius
    const step = TURN / nodes.length
    const { step: part, most } = STARTS[ring]
    const start = TOP + Math.min(part * step, most)
    nodes.sort(
      (a, b) =>
        (b.stakeHundredths ?? 0) - (a.stakeHundredths ?? 0) || byId(a, b)
    )
    for (const [at, { id }] of nodes.entries()) {
      angles.set(id, start + at * step)
      aways.set(id, radius)
    }
    rings.push({ ring, radius })
    edge = radius + largest
  }
  return { angles, aways, rings, edge, last: last ?? 0 }
})

// What each outer node fans out from: the node at the other end of its
// heaviest link to one nearer the focus, which may be the focus itself.
export const parentsOf = (graph: LayoutGraph) =>
  Effect.sync(() => {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
    const parents = new Map<string, { node: LayoutNode; weight: number }>()
    const offer = (child: LayoutNode, node: LayoutNode, weight: number) => {
      if (child.hop < 2 || node.hop >= child.hop) return
      const known = parents.get(child.id)
      const by = known === undefined ? 1 : weight - known.weight
      if (by > 0 || (by === 0 && byId(node, known!.node) < 0))
        parents.set(child.id, { node, weight })
    }
    for (const { source, target, stakeHundredths } of graph.links) {
      const one = nodes.get(source)
      const other = nodes.get(target)
      if (one === undefined || other === undefined) continue
      offer(one, other, stakeHundredths)
      offer(other, one, stakeHundredths)
    }
    return parents
  })

// Nodes that stand one step apart, in order: those of one fan, or of fans that
// have run into each other. `start` is where the first is, in radians, and
// `steps` the room they take.
interface Run {
  readonly start: number
  readonly steps: number
  readonly nodes: ReadonlyArray<LayoutNode>
}

// Two runs made one, moved as little as they can be, a node counting for one.
// Its empty places, if any, end it.
const joined = (one: Run, other: Run, step: number) =>
  Effect.sync((): Run => {
    const first = one.nodes.length
    const second = other.nodes.length
    return {
      start:
        (first * one.start + second * (other.start - first * step)) /
        (first + second),
      steps: one.steps + other.steps,
      nodes: [...one.nodes, ...other.nodes],
    }
  })

// Moves apart the runs that overlap, given in order round the circle, which
// has room for them all.
const spread = Effect.fnUntraced(function* (
  runs: ReadonlyArray<Run>,
  step: number
) {
  const apart: Array<Run> = []
  const push = Effect.fnUntraced(function* (run: Run) {
    let last = run
    for (;;) {
      const before = apart.at(-1)
      if (before === undefined) break
      if (before.start + before.steps * step <= last.start) break
      apart.pop()
      last = yield* joined(before, last, step)
    }
    apart.push(last)
  })
  for (const run of runs) yield* push(run)
  // The last may run into the first, a turn on.
  for (;;) {
    const [first] = apart
    const last = apart.at(-1)
    if (first === undefined || last === undefined || first === last) break
    if (last.start + last.steps * step <= first.start + TURN) break
    apart.shift()
    yield* push({ ...first, start: first.start + TURN })
  }
  return apart
})

// The hop beyond's and the custodians' ring, outside `edge` and the ring at
// `last`: each in the fan of its parent, the fans moved apart only as they overlap. Each next node is a
// step further round and a row further out, so a row's are several steps apart.
const placeOuter = Effect.fnUntraced(function* (
  graph: LayoutGraph,
  angles: ReadonlyMap<string, number>,
  { edge, last: inside }: { readonly edge: number; readonly last: number }
) {
  const outer = graph.nodes.filter(({ hop }) => hop >= 2)
  const angle = new Map<string, number>()
  const away = new Map<string, number>()
  if (outer.length === 0) return { angle, away }
  const largest = yield* largestOf(outer)
  const floor = Math.max(inside + OUTER_AWAY, edge + RING_GAP + largest)
  const gap = Math.max(2 * largest + OUTER_GAP, OUTER_SPACING * floor)
  // More rows as a ring at the floor would crowd, until they take more room
  // than a wider ring would.
  const rows = Math.max(
    1,
    Math.min(
      Math.ceil((outer.length * gap) / (TURN * floor)),
      Math.ceil(Math.sqrt(outer.length / TURN))
    )
  )
  const inRow = Math.ceil(outer.length / rows)
  const base = Math.max(floor, yield* roomFor(inRow, gap))
  const step = (2 * Math.asin(Math.min(1, gap / (2 * base)))) / rows

  const parents = yield* parentsOf(graph)
  // Each fan's nodes in order: by id, each followed by those that fan out from
  // it. The focus's own, and any with no link, are the fan at the top.
  const fans = new Map<string, Array<LayoutNode>>()
  for (const node of [...outer].sort(byId)) {
    const parent = parents.get(node.id)?.node
    const fan = parent === undefined || parent.hop === 0 ? "" : parent.id
    fans.set(fan, [...(fans.get(fan) ?? []), node])
  }
  const fanOf = (id: string): ReadonlyArray<LayoutNode> =>
    (fans.get(id) ?? []).flatMap((node) => [node, ...fanOf(node.id)])
  const around = [["", TOP] as const, ...angles]
    .map(([id, at]) => ({ at, nodes: fanOf(id) }))
    .filter(({ nodes }) => nodes.length > 0)
    .sort((a, b) => a.at - b.at)
  const runs = around.map(({ at, nodes }): Run => ({
    start: at - ((nodes.length - 1) / 2) * step,
    steps: nodes.length,
    nodes,
  }))
  // Empty places after the last, so that the ring's first node is in the row
  // after its last's.
  const last = runs.at(-1)!
  runs[runs.length - 1] = {
    ...last,
    steps: last.steps + inRow * rows - outer.length,
  }

  let at = 0
  const placed = yield* spread(runs, step)
  for (const run of placed)
    for (const [index, { id }] of run.nodes.entries()) {
      angle.set(id, run.start + index * step)
      away.set(id, base + (at++ % rows) * gap)
    }
  return { angle, away }
})

export const investorHarborLayout = Effect.fnUntraced(function* (
  graph: LayoutGraph
) {
  const { angles, aways, rings, ...within } = yield* placeRings(graph)
  const outer = yield* placeOuter(graph, angles, within)
  const positions: Record<string, { x: number; y: number }> = {}
  for (const { id } of graph.nodes) {
    const angle = angles.get(id) ?? outer.angle.get(id) ?? 0
    const away = aways.get(id) ?? outer.away.get(id) ?? 0
    positions[id] = { x: away * Math.cos(angle), y: away * Math.sin(angle) }
  }
  return { positions, rings } satisfies Layout as Layout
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
  for (const { ring, radius } of layout.rings)
    if (shown.has(ring)) cover(0, 0, radius)
  // With no ring to go by, as with all but the focus hidden, the room of the
  // first: a dot alone would fill the frame.
  if (shown.size === 0) cover(0, 0, FIRST_AWAY)
  return {
    left: x0 - MARGIN,
    top: y0 - MARGIN,
    right: x1 + MARGIN,
    bottom: y1 + MARGIN,
  } satisfies CanvasRect as CanvasRect
})
