import { describe, expect, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  codePrinted,
  dotDistance,
  dotRadius,
  labelOpacity,
  linkWidth,
  mapScene,
  type Scene,
  tooltipText,
} from "@/components/investor-harbor/map-scene"
import { type Filter, shownGraph } from "@/lib/investor-harbor-filters"
import type { Layout } from "@/lib/investor-harbor-layout"
import type { MapGraph, MapLink, MapNode } from "@/lib/investor-harbor-graph"

const holder = (move: MapNode["move"]): MapNode => ({
  id: "holder:PERINTIS",
  kind: "holder",
  issuerName: undefined,
  holding: {
    code: StockCode.make("TRUE"),
    holderName: "PT PERINTIS TRINITI PROPERTI TBK",
  },
  name: "PT PERINTIS TRINITI PROPERTI TBK",
  label: "PT PERINTIS TRINITI PROPERTI…",
  inside: undefined,
  band: "5%",
  origin: "local",
  investorType: "CP",
  stakeHundredths: 1234,
  shares: 1_000_000,
  value: undefined,
  radius: 10,
  focus: false,
  hop: 1,
  offList: move?.kind === "off list",
  move,
  owner: undefined,
  ownerOnly: false,
  labelled: true,
  refocus: undefined,
})

describe("tooltipText", () => {
  it.effect("names a holder's move and its change", () =>
    Effect.gen(function* () {
      const text = yield* tooltipText(
        holder({ kind: "down", percentageChange: -77 })
      )
      expect(text.split("\n")).toEqual([
        "PT PERINTIS TRINITI PROPERTI TBK",
        "12.34% of TRUE",
        "Local · Corporate",
        "Down −0.77%",
      ])
    })
  )

  it.effect("names a holding's value beside its stake", () =>
    Effect.gen(function* () {
      const text = yield* tooltipText({
        ...holder(undefined),
        value: 135_400_000_000,
      })
      expect(text.split("\n")[1]).toBe("12.34% of TRUE · Rp135.4 B")
    })
  )

  it.effect("names a crossing of 5%, and Unchanged with no change", () =>
    Effect.gen(function* () {
      const up = yield* tooltipText(
        holder({ kind: "up into 5%", percentageChange: undefined })
      )
      expect(up.split("\n").at(-1)).toBe("Up into 5%")
      const unchanged = yield* tooltipText(
        holder({ kind: "unchanged", percentageChange: undefined })
      )
      expect(unchanged.split("\n").at(-1)).toBe("Unchanged")
    })
  )

  it.effect("names an Off list holder's last % and the period it left", () =>
    Effect.gen(function* () {
      const month = yield* tooltipText({
        ...holder({
          kind: "off list",
          band: "1%",
          since: WibDate.make("2026-09-30"),
        }),
        origin: undefined,
        investorType: undefined,
        stakeHundredths: 300,
      })
      expect(month.split("\n")).toEqual([
        "PT PERINTIS TRINITI PROPERTI TBK",
        "3.00% of TRUE last",
        "Off list since Sep 2026",
      ])
      const day = yield* tooltipText(
        holder({
          kind: "off list",
          band: "5%",
          since: WibDate.make("2026-11-19"),
        })
      )
      expect(day.split("\n").at(-1)).toBe("Off list since 19 Nov 2026")
    })
  )

  it.effect(
    "names a stock with its issuer, and a holder focus's stake in it",
    () =>
      Effect.gen(function* () {
        const stock: MapNode = {
          ...holder({ kind: "up", percentageChange: 28 }),
          id: "stock:TLKM",
          kind: "stock",
          name: "TLKM",
          issuerName: "TELKOM INDONESIA (PERSERO) Tbk",
          holding: {
            code: StockCode.make("TLKM"),
            holderName: "THE BANK OF NEW YORK MELLON",
          },
          stakeHundredths: 652,
        }
        expect((yield* tooltipText(stock)).split("\n")).toEqual([
          "TLKM · TELKOM INDONESIA (PERSERO) Tbk",
          "6.52% held by THE BANK OF NEW YORK MELLON",
          "Up +0.28%",
        ])
        // A stock of the outer ring: no holding of its own.
        expect(
          yield* tooltipText({
            ...stock,
            holding: undefined,
            stakeHundredths: undefined,
            move: undefined,
          })
        ).toBe("TLKM · TELKOM INDONESIA (PERSERO) Tbk")
      })
  )

  it.effect("names a custodian, its broker code and the lots it holds", () =>
    Effect.gen(function* () {
      const custodian: MapNode = {
        ...holder(undefined),
        id: "custodian:YP",
        kind: "custodian",
        name: "MIRAE ASSET SEKURITAS INDONESIA",
        inside: "YP",
        band: undefined,
        origin: undefined,
        investorType: undefined,
        holding: undefined,
        stakeHundredths: undefined,
        shares: 4_525_939_584,
      }
      expect((yield* tooltipText(custodian)).split("\n")).toEqual([
        "MIRAE ASSET SEKURITAS INDONESIA · YP",
        "Custodian of 45,259,395.84 lots in view",
      ])
      expect(
        (yield* tooltipText({ ...custodian, inside: undefined })).split("\n")
      ).toEqual([
        "MIRAE ASSET SEKURITAS INDONESIA",
        "Custodian of 45,259,395.84 lots in view",
      ])
    })
  )
})

describe("mapScene", () => {
  const stock: MapNode = {
    ...holder(undefined),
    id: "stock:BSDE",
    kind: "stock",
    hop: 0,
    name: "BSDE",
    label: "BSDE",
    inside: "BSDE",
    band: undefined,
    move: undefined,
    radius: 12,
    focus: true,
    labelled: false,
  }
  const custodian: MapNode = {
    ...stock,
    id: "custodian:YP",
    kind: "custodian",
    hop: 3,
    focus: false,
    name: "MIRAE",
    label: "MIRAE",
    inside: "YP",
  }
  const link = (
    id: string,
    target: string,
    kind: MapLink["kind"],
    source = stock.id
  ): MapLink => ({
    id,
    source,
    target,
    band: "5%",
    stakeHundredths: 0,
    width: 2,
    kind,
    owner: undefined,
  })
  const graph = {
    key: "stock:BSDE@2026-11-20",
    nodes: [
      stock,
      holder({ kind: "up", percentageChange: 1 }),
      {
        ...holder({
          kind: "off list",
          band: "1%",
          since: WibDate.make("2026-09-30"),
        }),
        id: "holder:LEFT",
        labelled: false,
      },
      { ...holder(undefined), id: "holder:ONE", band: "1%", origin: "foreign" },
      custodian,
      { ...custodian, id: "custodian:CITI", inside: undefined },
    ],
    links: [
      link("held", "holder:PERINTIS", "holding"),
      link("kept", "holder:ONE", "holding"),
      link("left", "holder:LEFT", "off list"),
      {
        ...link("through", "holder:PERINTIS", "custodian", "custodian:YP"),
        stakeHundredths: 50,
      },
      {
        ...link("also", "holder:ONE", "custodian", "custodian:YP"),
        stakeHundredths: 20,
      },
    ],
  } satisfies MapGraph
  const layout = {
    rings: [],
    orbits: [],
    positions: Object.fromEntries(
      graph.nodes.map(({ id }, at) => [id, { x: 40 * at, y: at }])
    ),
  }
  const sceneFor = Effect.fnUntraced(function* (
    of: MapGraph,
    on: Layout,
    showOffList: boolean
  ) {
    const hidden = new Set<Filter>(showOffList ? [] : ["off list"])
    return yield* mapScene(of, on, yield* shownGraph(of, hidden))
  })
  const sceneOf = (showOffList: boolean) => sceneFor(graph, layout, showOffList)

  it.effect("hangs each node on what it fans out from, else on the focus", () =>
    Effect.gen(function* () {
      const hangs = (nodes: ReadonlyArray<{ id: string; hangs?: string }>) =>
        Object.fromEntries(nodes.map(({ id, hangs: on }) => [id, on]))
      const { nodes } = yield* sceneOf(true)
      expect(hangs(nodes)).toEqual({
        "stock:BSDE": undefined,
        "holder:PERINTIS": "stock:BSDE",
        "holder:LEFT": "stock:BSDE",
        "holder:ONE": "stock:BSDE",
        "custodian:YP": "holder:PERINTIS",
        "custodian:CITI": "stock:BSDE",
      })
    })
  )

  it.effect(
    "places each node, shaped by its kind, coloured by it or its origin and drawn by its band",
    () =>
      Effect.gen(function* () {
        const { nodes } = yield* sceneOf(true)
        expect(
          nodes.map(({ id, x, y, shape, color, look, code }) => [
            id,
            x,
            y,
            shape,
            color,
            look,
            code,
          ])
        ).toEqual([
          [
            "stock:BSDE",
            0,
            0,
            "circle",
            "var(--accent-primary)",
            "filled",
            "BSDE",
          ],
          [
            "holder:PERINTIS",
            40,
            1,
            "diamond",
            "var(--origin-local)",
            "filled",
            undefined,
          ],
          [
            "holder:LEFT",
            80,
            2,
            "diamond",
            "var(--semantic-neutral)",
            "off list",
            undefined,
          ],
          [
            "holder:ONE",
            120,
            3,
            "diamond",
            "var(--origin-foreign)",
            "outlined",
            undefined,
          ],
          [
            "custodian:YP",
            160,
            4,
            "hexagon",
            "var(--semantic-warning)",
            "filled",
            "YP",
          ],
          [
            "custodian:CITI",
            200,
            5,
            "hexagon",
            "var(--semantic-info)",
            "filled",
            undefined,
          ],
        ])
      })
  )

  it.effect(
    "hangs a node on what it circles, past a node of the hop beyond, shown or hidden",
    () =>
      Effect.gen(function* () {
        // YP's holder, of the hop beyond PERINTIS.
        const far: MapNode = {
          ...holder(undefined),
          id: "holder:FAR",
          hop: 2,
          band: undefined,
        }
        const of: MapGraph = {
          ...graph,
          nodes: [...graph.nodes, far],
          links: [
            ...graph.links,
            link("far", far.id, "holding", "holder:PERINTIS"),
            {
              ...link("most", far.id, "custodian", "custodian:YP"),
              stakeHundredths: 90,
            },
          ],
        }
        const on = {
          rings: [],
          orbits: [],
          positions: { ...layout.positions, [far.id]: { x: 7, y: 8 } },
        }
        const all = yield* mapScene(of, on, of)
        expect(all.hidden).toEqual([])
        expect(all.nodes.find(({ id }) => id === custodian.id)?.hangs).toBe(
          "holder:PERINTIS"
        )
        const shown = {
          nodes: of.nodes.filter((node) => node !== far),
          links: of.links,
        }
        const without = yield* mapScene(of, on, shown)
        expect(without.hidden).toEqual([
          { id: far.id, x: 7, y: 8, hangs: "holder:PERINTIS" },
        ])
        expect(without.nodes.find(({ id }) => id === custodian.id)?.hangs).toBe(
          "holder:PERINTIS"
        )
        expect(without.links.map(({ id }) => id)).not.toContain("far")
      })
  )

  it.effect("keeps an Off list stock's own shape", () =>
    Effect.gen(function* () {
      const { nodes } = yield* sceneFor(
        {
          ...graph,
          nodes: [
            { ...stock, hop: 1, band: "5%", focus: false, offList: true },
          ],
        },
        layout,
        true
      )
      expect(
        nodes.map(({ shape, look, color }) => [shape, look, color])
      ).toEqual([["circle", "off list", "var(--semantic-neutral)"]])
    })
  )

  it.effect(
    "dashes the Off list's links and the custodians', and paints the faintest first",
    () =>
      Effect.gen(function* () {
        const { links } = yield* sceneOf(true)
        expect(links.map(({ id, dashed }) => [id, dashed])).toEqual([
          // YP circles PERINTIS, by its heavier link.
          ["also", true],
          ["left", true],
          ["through", true],
          ["held", false],
          ["kept", false],
        ])
        const of = (id: string) =>
          links.find((each) => each.id === id)?.opacity ?? NaN
        expect(of("held")).toBe(of("kept"))
        expect(of("held")).toBeGreaterThan(of("through"))
        expect(of("through")).toBeGreaterThan(of("also"))
        expect(of("held")).toBeGreaterThan(of("left"))
      })
  )

  it.effect(
    "draws each orbit round its hub while a satellite of it is shown, the focus's round the centre",
    () =>
      Effect.gen(function* () {
        const owner: MapNode = {
          ...custodian,
          id: "holder:OWNER",
          kind: "holder",
          hop: 2,
          inside: undefined,
        }
        const of: MapGraph = {
          ...graph,
          nodes: [...graph.nodes, owner],
          links: [...graph.links, link("owns", owner.id, "owner")],
        }
        const on: Layout = {
          ...layout,
          positions: { ...layout.positions, [owner.id]: { x: 0, y: 70 } },
          orbits: [
            { hub: "stock:BSDE", radius: 70 },
            { hub: "holder:PERINTIS", radius: 60 },
            { hub: "holder:PERINTIS", radius: 90 },
            { hub: "holder:ONE", radius: 60 },
          ],
        }
        const orbits = (scene: Scene) =>
          scene.rings
            .filter(({ orbit }) => orbit)
            .map(({ id, y, around }) => [id, y, around])
        // YP circles PERINTIS by its heavier link, and nothing circles ONE.
        expect(orbits(yield* mapScene(of, on, of))).toEqual([
          ["orbit stock:BSDE 0", -70, undefined],
          ["orbit holder:PERINTIS 0", -60, "holder:PERINTIS"],
          ["orbit holder:PERINTIS 1", -90, "holder:PERINTIS"],
        ])
        const unshown = {
          nodes: of.nodes.filter(({ id }) => id !== "custodian:YP"),
          links: of.links,
        }
        expect(orbits(yield* mapScene(of, on, unshown))).toEqual([
          ["orbit stock:BSDE 0", -70, undefined],
        ])
      })
  )

  it.effect(
    "counts the focus's own that share a satellite, and names them in its tooltip",
    () =>
      Effect.gen(function* () {
        const far: MapNode = {
          ...stock,
          id: "stock:TLKM",
          name: "TLKM",
          label: "TLKM",
          inside: "TLKM",
          hop: 2,
          focus: false,
          issuerName: undefined,
        }
        const of: MapGraph = {
          ...graph,
          nodes: [...graph.nodes, far],
          links: [
            ...graph.links,
            link("a", far.id, "holding", "holder:PERINTIS"),
            link("b", far.id, "holding", "holder:ONE"),
          ],
        }
        const on: Layout = {
          ...layout,
          positions: { ...layout.positions, [far.id]: { x: 5, y: 5 } },
        }
        const scene = yield* mapScene(of, on, of)
        const nodeOf = (id: string) =>
          scene.nodes.find((node) => node.id === id)
        expect(nodeOf(far.id)?.shares).toBe(2)
        expect(nodeOf(far.id)?.label).toBe("TLKM")
        expect(nodeOf(far.id)?.text.split("\n").at(-1)).toBe(
          "Held here by PT PERINTIS TRINITI PROPERTI TBK, PT PERINTIS TRINITI PROPERTI TBK"
        )
        expect(nodeOf("custodian:YP")?.shares).toBe(2)
        expect(nodeOf("custodian:YP")?.text.split("\n").at(-1)).toBe(
          "Holds for PT PERINTIS TRINITI PROPERTI TBK, PT PERINTIS TRINITI PROPERTI TBK"
        )
        expect(nodeOf("custodian:CITI")?.shares).toBeUndefined()
        const alone = yield* mapScene(of, on, {
          nodes: of.nodes.filter(({ id }) => id !== "holder:ONE"),
          links: of.links,
        })
        expect(
          alone.nodes.find(({ id }) => id === far.id)?.shares
        ).toBeUndefined()
      })
  )

  it("draws an owner's dotted link wider than a dashed one, whatever the zoom", () => {
    const dashed = { width: 9, dashed: true }
    expect(linkWidth({ ...dashed, owner: true }, 0.1)).toBeGreaterThan(
      linkWidth(dashed, 0.1)
    )
    expect(linkWidth({ ...dashed, owner: true }, 10)).toBe(
      linkWidth({ ...dashed, owner: true }, 0.1)
    )
  })

  // Beside the focus and its first hop, as many of the hop beyond as make up
  // `count` drawn.
  const named = Effect.fnUntraced(function* (
    count: number,
    showOffList = false
  ) {
    const first = graph.nodes.filter(({ hop }) => hop < 2)
    const drawn = first.filter(({ offList }) => showOffList || !offList)
    const nodes: Array<MapNode> = [
      ...first,
      ...Array.from({ length: count - drawn.length }, (_, at) => ({
        ...custodian,
        id: `custodian:${at}`,
      })),
    ]
    const scene = yield* sceneFor(
      { ...graph, nodes },
      {
        rings: [],
        orbits: [],
        positions: Object.fromEntries(
          nodes.map(({ id }, at) => [id, { x: at, y: 0 }])
        ),
      },
      showOffList
    )
    return {
      drawn: scene.nodes.length,
      labelled: scene.nodes
        .filter(({ labelled }) => labelled)
        .map(({ id }) => id),
    }
  })

  it.effect(
    "names every node up to 300 drawn, and above that its first hop",
    () =>
      Effect.gen(function* () {
        const all = yield* named(300)
        expect([all.drawn, all.labelled.length]).toEqual([300, 300])
        const most = yield* named(301)
        expect(most.drawn).toBe(301)
        expect(most.labelled).toEqual(["holder:PERINTIS", "holder:ONE"])
        // The Off list counts only while it is shown.
        const left = yield* named(300, true)
        expect([left.drawn, left.labelled.length]).toEqual([300, 300])
        expect((yield* named(301, true)).labelled).toEqual(most.labelled)
      })
  )

  it.effect(
    "leaves the Off list out while it is hidden, and a node not laid out",
    () =>
      Effect.gen(function* () {
        const hidden = yield* sceneOf(false)
        expect(hidden.nodes.map(({ id }) => id)).not.toContain("holder:LEFT")
        expect(hidden.links.map(({ id }) => id)).not.toContain("left")
        const partial = yield* sceneFor(
          graph,
          {
            rings: [],
            orbits: [],
            positions: { "stock:BSDE": { x: 0, y: 0 } },
          },
          true
        )
        expect(partial.nodes.map(({ id }) => id)).toEqual(["stock:BSDE"])
        expect(partial.links).toEqual([])
      })
  )

  it.effect("draws each ring with a node shown, and its label", () =>
    Effect.gen(function* () {
      const ringed = {
        ...layout,
        rings: [
          { ring: "5%" as const, radius: 100 },
          { ring: "1%" as const, radius: 180 },
          { ring: "off list" as const, radius: 260 },
        ],
      }
      const labels = (scene: Scene) => scene.rings.map(({ label }) => label)
      const all = yield* sceneFor(graph, ringed, true)
      expect(all.rings.map(({ id, x, y, label }) => [id, x, y, label])).toEqual(
        [
          ["ring 5%", 0, -100, "5% and above"],
          ["ring 1%", 0, -180, "1% to 5%"],
          ["ring off list", 0, -260, "Off list"],
        ]
      )
      expect(labels(yield* sceneFor(graph, ringed, false))).toEqual([
        "5% and above",
        "1% to 5%",
      ])
      // Its label is drawn clear of the largest of its dots.
      const five = graph.nodes.find(({ band }) => band === "5%")!
      const sized = (id: string, radius: number) => ({ ...five, id, radius })
      const { rings } = yield* sceneFor(
        { ...graph, nodes: [sized("a", 9), sized("b", 30), sized("c", 4)] },
        {
          ...ringed,
          positions: Object.fromEntries(
            ["a", "b", "c"].map((id) => [id, { x: 0, y: 0 }])
          ),
        },
        true
      )
      expect(rings[0]?.largest.radius).toBe(30)
      const fewer = {
        ...graph,
        nodes: graph.nodes.filter(({ band }) => band !== "1%"),
      }
      expect(labels(yield* sceneFor(fewer, ringed, true))).toEqual([
        "5% and above",
        "Off list",
      ])
    })
  )

  it.effect("names each node with its tooltip", () =>
    Effect.gen(function* () {
      const { nodes } = yield* sceneOf(true)
      expect(nodes[0]?.text).toBe("BSDE · focus stock")
    })
  )
})

// A dot's and a link's size in px, at 1/4 px a layout unit, as fit-to-view
// gives a hub's map, and at 4.
describe("sizes in px", () => {
  it("never draws a stock smaller than its code, nor any other at less than its radius", () => {
    const stock = { radius: 12, minRadius: 13 }
    const other = { radius: 5, minRadius: 0 }
    expect([dotRadius(stock, 0.25), dotRadius(other, 0.25)]).toEqual([13, 1.25])
    expect([dotRadius(stock, 4), dotRadius(other, 4)]).toEqual([48, 20])
  })

  it("draws a link at least 0.5 px wide, and a dashed one always 1", () => {
    const held = { width: 1, dashed: false }
    const left = { width: 1, dashed: true }
    expect([linkWidth(held, 0.25), linkWidth(held, 4)]).toEqual([0.5, 4])
    expect([linkWidth(left, 0.25), linkWidth(left, 4)]).toEqual([1, 1])
  })

  it("is picked by the edge of its shape, at any zoom", () => {
    const at = (shape: "circle" | "diamond" | "hexagon", zoom: number) =>
      dotDistance(
        { shape, radius: 10, minRadius: 20 },
        { x: 100, y: 100 },
        { x: 115, y: 115 },
        zoom
      )
    expect(at("circle", 1)).toBeCloseTo(21.21 - 20, 2)
    expect(at("diamond", 1)).toBeCloseTo(21.21 - 14.14, 2)
    expect(at("circle", 4)).toBeCloseTo(84.85 - 40, 2)
    expect(at("diamond", 4)).toBeCloseTo(84.85 - 28.28, 2)
  })

  it("prints a code inside from 10 px", () => {
    const node = { code: "CP", radius: 5, minRadius: 0 }
    expect(codePrinted(node, 1.99)).toBe(false)
    expect(codePrinted(node, 2)).toBe(true)
    expect(codePrinted({ ...node, code: undefined }, 4)).toBe(false)
  })

  it("labels the labelled and the active, unless its code is printed, and the searched always", () => {
    const stock = {
      id: "a",
      code: "BSDE",
      label: "BSDE",
      labelled: true,
      radius: 12,
      minRadius: 0,
    }
    const none = { active: 0, searched: 0 }
    expect(labelOpacity(stock, 0.25, none)).toBe(1)
    expect(labelOpacity(stock, 4, none)).toBe(0)
    expect(labelOpacity(stock, 4, { ...none, searched: 1 })).toBe(1)
    const other = { ...stock, labelled: false }
    expect(labelOpacity(other, 0.25, none)).toBe(0)
    expect(labelOpacity(other, 0.25, { ...none, active: 1 })).toBe(1)
    expect(labelOpacity(other, 4, { ...none, active: 1 })).toBe(0)
  })

  it("fades a label in as its node becomes the active or the searched, and one always shown never", () => {
    const other = {
      id: "a",
      code: undefined,
      label: "DJONI",
      labelled: false,
      radius: 5,
      minRadius: 0,
    }
    expect(labelOpacity(other, 1, { active: 0.3, searched: 0 })).toBe(0.3)
    expect(labelOpacity(other, 1, { active: 0.3, searched: 0.6 })).toBe(0.6)
    const labelled = { ...other, labelled: true }
    expect(labelOpacity(labelled, 1, { active: 0.3, searched: 0 })).toBe(1)
  })
})
