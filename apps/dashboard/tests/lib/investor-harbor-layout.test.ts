import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  fitExtent,
  investorHarborLayout,
  type Layout,
  type LayoutGraph,
  layoutInputOf,
} from "@/lib/investor-harbor-layout"

type Node = LayoutGraph["nodes"][number]
type Link = LayoutGraph["links"][number]

const focus = (id = "stock:TRUE"): Node => ({
  id,
  radius: 22,
  hop: 0,
  band: undefined,
  offList: false,
  stakeHundredths: undefined,
})
const held = (
  id: string,
  band: Node["band"],
  stakeHundredths: number,
  rest: Partial<Node> = {}
): Node => ({
  id,
  radius: 8,
  hop: 1,
  band,
  offList: false,
  stakeHundredths,
  ...rest,
})
const beyond = (id: string, rest: Partial<Node> = {}): Node => ({
  id,
  radius: 12,
  hop: 2,
  band: undefined,
  offList: false,
  stakeHundredths: undefined,
  ...rest,
})
const link = (source: string, target: string, stake = 100): Link => ({
  source,
  target,
  stakeHundredths: stake,
})

// A stock of `size` nodes: 30% its holders, a third of them of each ring, and
// the rest their other stocks, each held by two, and by the first most.
const hub = (size: number): LayoutGraph => {
  const holders = Math.round((size - 1) * 0.3)
  const nodes = [focus()]
  const links: Array<Link> = []
  for (let at = 0; at < holders; at++) {
    const id = `holder:${at}`
    nodes.push(
      held(id, at % 3 === 0 ? "5%" : "1%", 100 + ((at * 37) % 900), {
        offList: at % 3 === 2,
        radius: 5 + (at % 15),
      })
    )
    links.push(link("stock:TRUE", id, 100 + ((at * 37) % 900)))
  }
  for (let at = 0; nodes.length < size; at++) {
    const id = `stock:${at}`
    nodes.push(beyond(id, { radius: 12 + (at % 5) }))
    links.push(link(`holder:${at % holders}`, id, 300))
    links.push(link(`holder:${(at * 7 + 1) % holders}`, id, 200))
  }
  return { nodes, links }
}

const placeOf = (layout: Layout, id: string) =>
  layout.positions[id] ?? { x: NaN, y: NaN }
const awayOf = (layout: Layout, id: string) => {
  const { x, y } = placeOf(layout, id)
  return Math.hypot(x, y)
}
// Clockwise from the top, in degrees, from 0 to 360.
const turnOf = (layout: Layout, id: string) => {
  const { x, y } = placeOf(layout, id)
  return ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360
}
// How far apart two are round the centre, in degrees.
const apart = (layout: Layout, one: string, other: string) => {
  const by = Math.abs(turnOf(layout, one) - turnOf(layout, other))
  return Math.min(by, 360 - by)
}
const ringsOf = (layout: Layout) =>
  layout.rings.map(({ ring, radius }) => [ring, radius])
// The node `id` circles: the one whose orbit it is on.
const circles = (layout: Layout, id: string) => {
  const at = placeOf(layout, id)
  return layout.orbits.find(({ hub: of, radius }) => {
    const centre = placeOf(layout, of)
    return (
      Math.abs(Math.hypot(at.x - centre.x, at.y - centre.y) - radius) < 1e-6
    )
  })?.hub
}
const radiusOf = (layout: Layout, ring: string) =>
  layout.rings.find((each) => each.ring === ring)?.radius ?? NaN

describe("investorHarborLayout", () => {
  it.effect(
    "puts the focus at the centre and each band on its own ring, the Off list outside both",
    () =>
      Effect.gen(function* () {
        const layout = yield* investorHarborLayout({
          nodes: [
            focus(),
            held("holder:FIVE", "5%", 900),
            held("holder:ONE", "1%", 200),
            held("holder:LEFT", "5%", 700, { offList: true }),
          ],
          links: [],
        })
        expect(layout.positions["stock:TRUE"]).toEqual({ x: 0, y: 0 })
        expect(layout.rings.map(({ ring }) => ring)).toEqual([
          "5%",
          "1%",
          "off list",
        ])
        const [five, one, left] = layout.rings.map(({ radius }) => radius)
        expect(awayOf(layout, "holder:FIVE")).toBeCloseTo(five ?? 0)
        expect(awayOf(layout, "holder:ONE")).toBeCloseTo(one ?? 0)
        expect(awayOf(layout, "holder:LEFT")).toBeCloseTo(left ?? 0)
        expect(one).toBeGreaterThan((five ?? 0) + 16)
        expect(left).toBeGreaterThan((one ?? 0) + 16)
      })
  )

  it.effect("orders each ring by stake, clockwise from the top", () =>
    Effect.gen(function* () {
      const nodes = [focus()]
      // 5% stakes from 900 down, 1% from 490 down, 12 of each.
      for (const at of [7, 2, 11, 0, 5, 9, 1, 10, 3, 8, 4, 6]) {
        nodes.push(held(`five:${at}`, "5%", 900 - 10 * at))
        nodes.push(held(`one:${at}`, "1%", 490 - 10 * at))
        nodes.push(held(`left:${at}`, "1%", 450 - 10 * at, { offList: true }))
      }
      const layout = yield* investorHarborLayout({ nodes, links: [] })
      for (const ring of ["five", "one", "left"]) {
        const turns = Array.from({ length: 12 }, (_, at) =>
          turnOf(layout, `${ring}:${at}`)
        )
        expect(turns).toEqual([...turns].sort((a, b) => a - b))
        // Evenly, the largest at the top or just after it.
        expect(turns[0]).toBeLessThanOrEqual(15)
        expect((turns[5] ?? 0) - (turns[4] ?? 0)).toBeCloseTo(30)
      }
      expect(turnOf(layout, "five:0")).toBeCloseTo(0)
    })
  )

  it.effect("starts a ring of one near the top", () =>
    Effect.gen(function* () {
      for (const [band, offList] of [
        ["5%", false],
        ["1%", false],
        ["1%", true],
      ] as const) {
        const layout = yield* investorHarborLayout({
          nodes: [focus(), held("holder:A", band, 300, { offList })],
          links: [],
        })
        expect(turnOf(layout, "holder:A")).toBeLessThanOrEqual(15)
      }
    })
  )

  it.effect("puts a holding of no band on the 5% ring", () =>
    Effect.gen(function* () {
      const layout = yield* investorHarborLayout({
        nodes: [focus(), held("holder:A", undefined, 300)],
        links: [],
      })
      expect(layout.rings.map(({ ring }) => ring)).toEqual(["5%"])
    })
  )

  it.effect("keeps rings of large dots clear of each other", () =>
    Effect.gen(function* () {
      const layout = yield* investorHarborLayout({
        nodes: [
          focus(),
          held("holder:A", "5%", 900, { radius: 60 }),
          held("holder:B", "1%", 400, { radius: 60 }),
        ],
        links: [],
      })
      expect(radiusOf(layout, "5%")).toBeGreaterThan(22 + 60)
      expect(radiusOf(layout, "1%")).toBeGreaterThan(
        radiusOf(layout, "5%") + 120
      )
    })
  )

  it.effect("leaves no ring for an empty band", () =>
    Effect.gen(function* () {
      const ones = [held("holder:ONE", "1%", 200)]
      const alone = yield* investorHarborLayout({
        nodes: [focus(), ...ones],
        links: [],
      })
      expect(alone.rings.map(({ ring }) => ring)).toEqual(["1%"])
      const both = yield* investorHarborLayout({
        nodes: [focus(), held("holder:FIVE", "5%", 900), ...ones],
        links: [],
      })
      // It is where the missing one would be.
      expect(radiusOf(alone, "1%")).toBe(radiusOf(both, "5%"))
    })
  )

  it.effect("splits a crowded band in rows, the larger stakes inside", () =>
    Effect.gen(function* () {
      const layout = yield* investorHarborLayout({
        nodes: [
          focus(),
          ...Array.from({ length: 90 }, (_, at) =>
            held(`holder:${at}`, "1%", 1000 - at)
          ),
        ],
        links: [],
      })
      const radii = layout.rings.map(({ radius }) => radius)
      expect(layout.rings.every(({ ring }) => ring === "1%")).toBe(true)
      expect(radii.length).toBeGreaterThan(1)
      expect(radii).toEqual([...radii].sort((a, b) => a - b))
      const aways = Array.from({ length: 90 }, (_, at) =>
        Math.round(awayOf(layout, `holder:${at}`))
      )
      for (const away of aways)
        expect(radii.some((radius) => Math.abs(radius - away) < 1)).toBe(true)
      expect(aways).toEqual([...aways].sort((a, b) => a - b))
    })
  )

  it.effect("leaves the names of a ring room", () =>
    Effect.gen(function* () {
      const layout = yield* investorHarborLayout({
        nodes: [
          focus(),
          ...Array.from({ length: 12 }, (_, at) =>
            held(`holder:${at}`, "5%", 900 - at, { radius: 18 })
          ),
        ],
        links: [],
      })
      const one = placeOf(layout, "holder:0")
      const next = placeOf(layout, "holder:1")
      expect(Math.hypot(one.x - next.x, one.y - next.y)).toBeGreaterThan(100)
      expect(radiusOf(layout, "5%")).toBeGreaterThanOrEqual(150)
    })
  )

  it.effect("takes no room for a holder with no satellites", () =>
    Effect.gen(function* () {
      const holders = ["A", "B", "C", "D"].map((id, at) =>
        held(`holder:${id}`, "5%", 900 - at)
      )
      const bare = yield* investorHarborLayout({
        nodes: [focus(), ...holders],
        links: [],
      })
      expect(ringsOf(bare)).toEqual([["5%", 150]])
      expect(bare.orbits).toEqual([])
      const one = yield* investorHarborLayout({
        nodes: [focus(), ...holders, beyond("stock:BSDE")],
        links: [link("holder:A", "stock:BSDE")],
      })
      expect(one.orbits.map((orbit) => orbit.hub)).toEqual(["holder:A"])
    })
  )

  it.effect("lays out a focus alone", () =>
    Effect.gen(function* () {
      const layout = yield* investorHarborLayout({
        nodes: [focus()],
        links: [],
      })
      expect(layout).toEqual({
        positions: { "stock:TRUE": { x: 0, y: 0 } },
        rings: [],
        orbits: [],
      })
      const extent = yield* fitExtent(layout, [focus()])
      expect(extent.left).toBeLessThan(extent.right)
      expect(extent.top).toBeLessThan(extent.bottom)
    })
  )

  it.effect(
    "circles the hop beyond and the custodians round the holder of their heaviest link",
    () =>
      Effect.gen(function* () {
        const ids = ["A", "B", "C", "D", "E", "F"]
        const layout = yield* investorHarborLayout({
          nodes: [
            focus(),
            ...ids.map((id, at) =>
              held(`holder:${id}`, "5%", 900 - 10 * at, {
                offList: id === "F",
              })
            ),
            beyond("stock:OF-B"),
            beyond("stock:MOST-B"),
            beyond("custodian:C", { hop: 3 }),
          ],
          links: [
            ...ids.map((id) => link("stock:TRUE", `holder:${id}`, 900)),
            link("holder:B", "stock:OF-B"),
            link("holder:D", "stock:MOST-B", 200),
            link("holder:B", "stock:MOST-B", 300),
            link("custodian:C", "holder:C", 500),
            link("custodian:C", "holder:E", 400),
          ],
        })
        expect(circles(layout, "stock:OF-B")).toBe("holder:B")
        expect(circles(layout, "stock:MOST-B")).toBe("holder:B")
        expect(circles(layout, "custodian:C")).toBe("holder:C")
      })
  )

  it.effect(
    "circles a custodian round what the holder it holds for circles, or round the focus",
    () =>
      Effect.gen(function* () {
        const layout = yield* investorHarborLayout({
          nodes: [
            focus("holder:DJONI"),
            ...["A", "B", "C", "D"].map((id, at) =>
              held(`stock:${id}`, "5%", 900 - at)
            ),
            beyond("holder:FAR"),
            beyond("custodian:FAR", { hop: 3 }),
            beyond("custodian:OWN", { hop: 3 }),
            beyond("custodian:BOTH", { hop: 3 }),
          ],
          links: [
            link("stock:C", "holder:FAR"),
            link("custodian:FAR", "holder:FAR", 50),
            link("custodian:OWN", "holder:DJONI", 50),
            link("custodian:BOTH", "holder:DJONI", 60),
            link("custodian:BOTH", "holder:FAR", 50),
          ],
        })
        expect(circles(layout, "holder:FAR")).toBe("stock:C")
        expect(circles(layout, "custodian:FAR")).toBe("stock:C")
        // Its heavier link is the focus's own.
        expect(circles(layout, "custodian:BOTH")).toBe("holder:DJONI")
        expect(circles(layout, "custodian:OWN")).toBe("holder:DJONI")
        // Inside the first ring.
        expect(awayOf(layout, "custodian:OWN")).toBeLessThan(
          radiusOf(layout, "5%") - 30
        )
      })
  )

  it.effect(
    "circles an ultimate beneficial owner round the larger holder it is reported through, or the focus when direct",
    () =>
      Effect.gen(function* () {
        for (const reverse of [false, true]) {
          const links = [
            link("holder:SMALL", "holder:OWNER", 0),
            link("holder:LARGE", "holder:OWNER", 0),
            link("stock:TRUE", "holder:DIRECT", 0),
          ]
          const layout = yield* investorHarborLayout({
            nodes: [
              focus(),
              held("holder:SMALL", "5%", 600),
              held("holder:LARGE", "5%", 900),
              beyond("holder:OWNER"),
              beyond("holder:DIRECT"),
            ],
            links: reverse ? [...links].reverse() : links,
          })
          expect(circles(layout, "holder:OWNER")).toBe("holder:LARGE")
          expect(circles(layout, "holder:DIRECT")).toBe("stock:TRUE")
        }
      })
  )

  it.effect(
    "circles of two links as heavy the larger stake's, then by id",
    () =>
      Effect.gen(function* () {
        const ids = ["A", "B", "C", "D"]
        const both = [link("holder:B", "stock:X"), link("holder:C", "stock:X")]
        for (const links of [both, [...both].reverse()]) {
          const layout = yield* investorHarborLayout({
            nodes: [
              focus(),
              ...ids.map((id, at) => held(`holder:${id}`, "5%", 900 - at)),
              beyond("stock:X"),
            ],
            links,
          })
          expect(circles(layout, "stock:X")).toBe("holder:B")
        }
      })
  )

  it.effect("reads each holder's band from how far out it is", () =>
    Effect.gen(function* () {
      const { nodes, links } = hub(300)
      const layout = yield* investorHarborLayout({ nodes, links })
      const aways = (ring: "5%" | "1%" | "off list") =>
        nodes
          .filter(
            (node) =>
              node.hop === 1 &&
              (node.offList ? "off list" : (node.band ?? "5%")) === ring
          )
          .map(({ id }) => awayOf(layout, id))
      const five = aways("5%")
      const one = aways("1%")
      const left = aways("off list")
      expect(Math.max(...five)).toBeLessThan(Math.min(...one))
      expect(Math.max(...one)).toBeLessThan(Math.min(...left))
    })
  )

  it.effect("circles a holder's satellites in more rows as they crowd", () =>
    Effect.gen(function* () {
      const rows = Effect.fnUntraced(function* (count: number) {
        const layout = yield* investorHarborLayout({
          nodes: [
            focus(),
            held("holder:A", "5%", 900),
            ...Array.from({ length: count }, (_, at) => beyond(`stock:${at}`)),
          ],
          links: Array.from({ length: count }, (_, at) =>
            link("holder:A", `stock:${at}`)
          ),
        })
        return layout.orbits.filter((orbit) => orbit.hub === "holder:A").length
      })
      const counts = [
        yield* rows(8),
        yield* rows(100),
        yield* rows(300),
        yield* rows(2000),
      ]
      expect(counts[0]).toBe(1)
      expect(new Set(counts).size).toBe(4)
      expect(counts).toEqual([...counts].sort((a, b) => a - b))
    })
  )

  it.effect(
    "puts a custodian focus's holders on the 5% ring and their stocks outside it",
    () =>
      Effect.gen(function* () {
        const layout = yield* investorHarborLayout({
          nodes: [
            focus("custodian:CC"),
            held("holder:A", "5%", 900),
            held("holder:B", "5%", 600),
            beyond("stock:BSDE"),
            beyond("custodian:PD", { hop: 3 }),
          ],
          links: [
            link("custodian:CC", "holder:A", 900),
            link("custodian:CC", "holder:B", 600),
            link("holder:B", "stock:BSDE", 600),
            link("custodian:PD", "holder:A", 10),
          ],
        })
        expect(ringsOf(layout)).toEqual([["5%", awayOf(layout, "holder:A")]])
        expect(awayOf(layout, "holder:B")).toBeCloseTo(radiusOf(layout, "5%"))
        expect(apart(layout, "stock:BSDE", "holder:B")).toBeLessThan(1)
        expect(apart(layout, "custodian:PD", "holder:A")).toBeLessThan(1)
        expect(awayOf(layout, "stock:BSDE")).toBeGreaterThan(
          radiusOf(layout, "5%") + 20
        )
      })
  )

  for (const size of [1, 2, 3, 10, 47, 300, 1000, 3000])
    it.effect(`overlaps no two of ${size} dots`, () =>
      Effect.gen(function* () {
        const { nodes, links } = hub(size)
        expect(nodes).toHaveLength(size)
        const layout = yield* investorHarborLayout({ nodes, links })
        const dots = nodes.map(({ id, radius }) => ({
          ...placeOf(layout, id),
          radius,
        }))
        let least = Infinity
        for (const [at, one] of dots.entries())
          for (const other of dots.slice(at + 1)) {
            const gap =
              Math.hypot(one.x - other.x, one.y - other.y) -
              one.radius -
              other.radius
            least = Math.min(least, gap)
          }
        expect(least).toBeGreaterThan(0)
      })
    )

  // A desktop's map, less what lies over its top. A stock's dot is drawn at
  // least 14 px in radius, the room its code takes (map-scene.ts).
  for (const size of [10, 40, 100, 200])
    it.effect(`overlaps no two of ${size} dots as fitted, in px`, () =>
      Effect.gen(function* () {
        const { nodes: all, links } = hub(size)
        // As large as the map's own (investor-harbor-graph.ts), the holders on one
        // ring, the largest they make.
        const nodes = all.map((node): Node => ({
          ...node,
          band: node.hop === 1 ? "1%" : undefined,
          offList: false,
          radius: node.hop === 0 ? 34 : node.hop === 1 ? 23 : 18,
        }))
        const layout = yield* investorHarborLayout({ nodes, links })
        const extent = yield* fitExtent(layout, nodes)
        const zoom = Math.min(
          950 / (extent.right - extent.left),
          840 / (extent.bottom - extent.top)
        )
        const dots = nodes.map(({ id, radius }) => ({
          ...placeOf(layout, id),
          radius: Math.max(id.startsWith("stock:") ? 14 : 0, radius * zoom),
        }))
        let least = Infinity
        for (const [at, one] of dots.entries())
          for (const other of dots.slice(at + 1))
            least = Math.min(
              least,
              Math.hypot(one.x - other.x, one.y - other.y) * zoom -
                one.radius -
                other.radius
            )
        expect(least).toBeGreaterThan(0)
      })
    )

  it.effect("overlaps no two dots of one crowded fan", () =>
    Effect.gen(function* () {
      for (const count of [1, 2, 3, 5, 9, 25, 26, 27, 120, 701]) {
        const ids = Array.from({ length: count }, (_, at) => `stock:${at}`)
        const layout = yield* investorHarborLayout({
          nodes: [
            focus(),
            held("holder:A", "5%", 900),
            held("holder:B", "5%", 800),
            ...ids.map((id) => beyond(id)),
          ],
          links: ids.map((id, at) =>
            link(at === 0 ? "holder:B" : "holder:A", id)
          ),
        })
        for (const [at, one] of ids.entries())
          for (const other of ids.slice(at + 1)) {
            const from = placeOf(layout, one)
            const to = placeOf(layout, other)
            expect(Math.hypot(from.x - to.x, from.y - to.y)).toBeGreaterThan(24)
          }
      }
    })
  )

  it.effect(
    "gives the same picture for the same graph, whatever order its nodes and links arrive in",
    () =>
      Effect.gen(function* () {
        const { nodes, links } = hub(300)
        const first = yield* investorHarborLayout({ nodes, links })
        expect(yield* investorHarborLayout({ nodes, links })).toEqual(first)
        const shuffled = {
          nodes: nodes.map((_, at) => nodes[(at * 7 + 3) % nodes.length]!),
          links: [...links].reverse(),
        }
        expect(new Set(shuffled.nodes).size).toBe(nodes.length)
        expect(yield* investorHarborLayout(shuffled)).toEqual(first)
      })
  )

  it.effect("breaks ties of stake by id", () =>
    Effect.gen(function* () {
      const nodes = ["C", "A", "B"].map((id) => held(`holder:${id}`, "5%", 900))
      const { positions } = yield* investorHarborLayout({
        nodes: [focus(), ...nodes],
        links: [],
      })
      const turns = ["A", "B", "C"].map((id) =>
        turnOf({ orbits: [], positions, rings: [] }, `holder:${id}`)
      )
      expect(turns).toEqual([...turns].sort((a, b) => a - b))
    })
  )
})

describe("layoutInputOf", () => {
  const base: LayoutGraph = {
    nodes: [focus(), held("holder:A", "5%", 900), beyond("stock:BSDE")],
    links: [
      link("stock:TRUE", "holder:A", 900),
      link("holder:A", "stock:BSDE", 300),
    ],
  }
  const keyOf = (graph: LayoutGraph) =>
    Effect.map(layoutInputOf(graph), ({ key }) => key)

  it.effect("keys graphs that lay out the same alike", () =>
    Effect.gen(function* () {
      expect(yield* keyOf(structuredClone(base))).toBe(yield* keyOf(base))
    })
  )

  it.effect("never keys alike two graphs that may lay out differently", () =>
    Effect.gen(function* () {
      const changed = (change: Partial<Node>): LayoutGraph => ({
        ...base,
        nodes: base.nodes.map((node) =>
          node.id === "holder:A" ? { ...node, ...change } : node
        ),
      })
      const heavier: LayoutGraph = {
        ...base,
        links: base.links.map((each) => ({ ...each, stakeHundredths: 301 })),
      }
      const keys = [
        base,
        changed({ id: "holder:B" }),
        changed({ radius: 9 }),
        changed({ hop: 2 }),
        changed({ band: "1%" }),
        changed({ offList: true }),
        changed({ stakeHundredths: 901 }),
        changed({ stakeHundredths: undefined }),
        heavier,
        { ...base, links: base.links.slice(1) },
        { ...base, nodes: base.nodes.slice(0, 2) },
      ]
      expect(new Set(yield* Effect.forEach(keys, keyOf)).size).toBe(keys.length)
    })
  )

  it.effect("carries only what a worker is to be posted", () =>
    Effect.gen(function* () {
      const { input } = yield* layoutInputOf({
        nodes: base.nodes.map((node) => ({ ...node, label: "A", move: {} })),
        links: base.links,
      })
      expect(input).toEqual(base)
    })
  )
})

describe("fitExtent", () => {
  it.effect("bounds every node shown, and its ring", () =>
    Effect.gen(function* () {
      const all = hub(60)
      const layout = yield* investorHarborLayout(all)
      const extent = yield* fitExtent(layout, all.nodes)
      for (const { x, y } of Object.values(layout.positions)) {
        expect(x).toBeGreaterThanOrEqual(extent.left)
        expect(x).toBeLessThanOrEqual(extent.right)
        expect(y).toBeGreaterThanOrEqual(extent.top)
        expect(y).toBeLessThanOrEqual(extent.bottom)
      }
      const one = {
        nodes: [focus(), held("holder:A", "5%", 900)],
        links: [],
      }
      const ringed = yield* investorHarborLayout(one)
      const radius = radiusOf(ringed, "5%")
      expect(yield* fitExtent(ringed, one.nodes)).toEqual({
        left: -radius - 40,
        // The dot at the top, outside the ring.
        top: -radius - 8 - 40,
        right: radius + 40,
        bottom: radius + 40,
      })
    })
  )

  it.effect("leaves a focus shown alone the room of a ring", () =>
    Effect.gen(function* () {
      const nodes = [focus(), held("holder:A", "5%", 900)]
      const layout = yield* investorHarborLayout({ nodes, links: [] })
      const { left, right } = yield* fitExtent(layout, [focus()])
      expect([left, right]).toEqual([-190, 190])
    })
  )

  it.effect(
    "fits the nodes shown only, as with the Off list hidden, on the same layout",
    () =>
      Effect.gen(function* () {
        const listed = [
          focus(),
          held("holder:A", "5%", 900),
          held("holder:B", "1%", 200),
        ]
        const left = held("holder:LEFT", "1%", 300, { offList: true })
        const layout = yield* investorHarborLayout({
          nodes: [...listed, left],
          links: [],
        })
        const extent = yield* fitExtent(layout, listed)
        expect(extent.bottom).toBe(radiusOf(layout, "1%") + 40)
        const all = yield* fitExtent(layout, [...listed, left])
        expect(all.bottom).toBe(radiusOf(layout, "off list") + 40)
      })
  )

  it.effect("takes a node shown where a drag has it, and none hidden", () =>
    Effect.gen(function* () {
      const listed = [focus(), held("holder:A", "5%", 900)]
      const left = held("holder:LEFT", "1%", 300, { offList: true })
      const layout = yield* investorHarborLayout({
        nodes: [...listed, left],
        links: [],
      })
      const extent = yield* fitExtent(
        layout,
        listed,
        new Map([
          ["holder:A", { x: 5_000, y: 0 }],
          ["holder:LEFT", { x: 0, y: 9_000 }],
        ])
      )
      const radius = radiusOf(layout, "5%")
      expect(extent).toEqual({
        left: -radius - 40,
        top: -radius - 40,
        right: 5_000 + 8 + 40,
        bottom: radius + 40,
      })
    })
  )
})
