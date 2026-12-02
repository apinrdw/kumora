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
  labelledOf,
  tooltipText,
} from "@/components/investor-harbor/map-scene"
import { HolderKey } from "@/domain/holdings"
import { type Filter, shownGraph } from "@/lib/investor-harbor-filters"
import type { Layout } from "@/lib/investor-harbor-layout"
import type { MapGraph, MapLink, MapNode } from "@/lib/investor-harbor-graph"
import type { InvestorHarborLink } from "@/server/holdings/investor-harbor-schema"

// The read's row a node is drawn at.
const row = (code: string, name: string): InvestorHarborLink => ({
  code: StockCode.make(code),
  band: "5%",
  holder: HolderKey.make(name),
  name,
  percentageHundredths: 1234,
  shares: 1_000_000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  crossing: undefined,
  gap: false,
})

const holder = (move: MapNode["move"]): MapNode => ({
  id: "holder:PERINTIS",
  kind: "holder",
  issuerName: undefined,
  holding: row("TRUE", "PT PERINTIS TRINITI PROPERTI TBK"),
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
      // With no close that day, no value.
      expect(text.split("\n")).toEqual([
        "PT PERINTIS TRINITI PROPERTI TBK",
        "12.34% of TRUE · —",
        "Local · Corporate",
        "Down ▼ 0.77%",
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
          holding: row("TLKM", "THE BANK OF NEW YORK MELLON"),
          stakeHundredths: 652,
        }
        expect((yield* tooltipText(stock)).split("\n")).toEqual([
          "TLKM · TELKOM INDONESIA (PERSERO) Tbk",
          "6.52% held by THE BANK OF NEW YORK MELLON · —",
          "Up ▲ 0.28%",
        ])
        // A stock of the hop beyond: no holding of its own.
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
    holding: undefined,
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

  it.effect("hangs each node on what it circles, else on the focus", () =>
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
          // Teal is never data: a stock is neutral, told by its shape.
          [
            "stock:BSDE",
            0,
            0,
            "square",
            "var(--text-secondary)",
            "filled",
            "BSDE",
          ],
          [
            "holder:PERINTIS",
            40,
            1,
            "circle",
            "var(--origin-local)",
            "filled",
            undefined,
          ],
          [
            "holder:LEFT",
            80,
            2,
            "circle",
            "var(--semantic-neutral)",
            "off list",
            undefined,
          ],
          [
            "holder:ONE",
            120,
            3,
            "circle",
            "var(--origin-foreign)",
            "outlined",
            undefined,
          ],
          // Amber and blue are foreign and domestic's: a broker is filled, a
          // custodian bank outlined.
          [
            "custodian:YP",
            160,
            4,
            "diamond",
            "var(--text-muted)",
            "filled",
            "YP",
          ],
          [
            "custodian:CITI",
            200,
            5,
            "diamond",
            "var(--text-muted)",
            "outlined",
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
      ).toEqual([["square", "off list", "var(--semantic-neutral)"]])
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
        // No spoke at rest, from the focus or to its Off list, nor a
        // satellite's to another than what it circles: each shows as an end
        // is emphasised.
        const of = (id: string) =>
          links.find((each) => each.id === id)?.opacity ?? NaN
        expect([of("held"), of("kept"), of("left"), of("also")]).toEqual([
          0, 0, 0, 0,
        ])
        expect(of("through")).toBeGreaterThan(0)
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

  // `count` holders of the 5% band round a ring of `radius`, by stake from
  // 12 o'clock, `moved` of them Up.
  const ring = (count: number, radius: number, moved: ReadonlySet<number>) => {
    const nodes: Array<MapNode> = Array.from({ length: count }, (_, at) => ({
      ...holder(
        moved.has(at)
          ? { kind: "up", percentageChange: 1 }
          : { kind: "unchanged", percentageChange: undefined }
      ),
      id: `holder:${String(at).padStart(2, "0")}`,
      stakeHundredths: 2000 - at,
    }))
    const positions = Object.fromEntries(
      nodes.map(({ id }, at) => {
        const turn = 0.5 + (at / count) * (2 * Math.PI - 1)
        return [id, { x: radius * Math.sin(turn), y: -radius * Math.cos(turn) }]
      })
    )
    return { nodes, positions }
  }
  const labelledIn = (count: number, radius: number, moved: Array<number>) =>
    Effect.gen(function* () {
      const { nodes, positions } = ring(count, radius, new Set(moved))
      const labelled = yield* labelledOf([stock, ...nodes], { positions })
      return [...labelled]
        .filter((id) => id !== stock.id)
        .map((id) => Number(id.split(":")[1]))
        .sort((a, b) => a - b)
    })

  it.effect(
    "labels at rest the focus, up to 8 of a ring's largest stakes at least 120 apart, and every holder that moved",
    () =>
      Effect.gen(function* () {
        // 12 on a ring of 1,000: each about 440 from the next, the 8
        // largest labelled.
        expect(yield* labelledIn(12, 1000, [])).toEqual([
          0, 1, 2, 3, 4, 5, 6, 7,
        ])
        // 40 on a ring of 400: each about 55 from the next, so the largest
        // and every third after it.
        expect(yield* labelledIn(40, 400, [])).toEqual([
          0, 3, 6, 9, 12, 15, 18, 21,
        ])
        // A holder that moved besides, however small or near.
        expect(yield* labelledIn(40, 400, [1, 39])).toEqual([
          0, 1, 3, 6, 9, 12, 15, 18, 21, 39,
        ])
        // The focus, always.
        const { positions } = ring(1, 100, new Set())
        expect(yield* labelledOf([stock], { positions })).toEqual(
          new Set([stock.id])
        )
      })
  )

  it.effect(
    "labels no satellite at rest, but names it as shown round a hub of few",
    () =>
      Effect.gen(function* () {
        const { nodes } = yield* sceneOf(true)
        const yp = nodes.find(({ id }) => id === "custodian:YP")
        expect(yp).toMatchObject({ labelled: false, satellite: true })
        expect(yp?.named).toBe(true)
        expect(nodes.find(({ id }) => id === "holder:PERINTIS")).toMatchObject({
          labelled: true,
          move: "up",
        })
        expect(
          nodes.find(({ id }) => id === "holder:ONE")?.move
        ).toBeUndefined()
        expect(nodes.find(({ id }) => id === "holder:LEFT")?.move).toBe(
          "off list"
        )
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

  it.effect(
    "draws each band with a node shown as an annulus under its ring, named with its count and, round a stock, its %",
    () =>
      Effect.gen(function* () {
        const ringed = {
          ...layout,
          rings: [
            { ring: "5%" as const, radius: 100 },
            { ring: "1%" as const, radius: 180 },
            { ring: "1%" as const, radius: 220 },
            { ring: "off list" as const, radius: 300 },
          ],
        }
        const drawn = (scene: Scene) =>
          scene.rings.map(({ id, y, fill, label }) => [id, y, fill, label])
        expect(drawn(yield* sceneFor(graph, ringed, true))).toEqual([
          // From the outside in, each between its rings and the next's.
          ["band off list", -(300 + 60), "var(--harbor-band-off)", ""],
          ["band 1%", -(220 + 40), "var(--harbor-band-1)", ""],
          ["band 5%", -(100 + 40), "var(--harbor-band-5)", ""],
          ["band hole", -42, "var(--bg-canvas)", ""],
          ["ring 5%", -100, undefined, "5% AND ABOVE · 1 · 12.34%"],
          ["ring 1%", -180, undefined, "1% TO 5% · 1 · 12.34%"],
          ["ring 1% 1", -220, undefined, ""],
          ["ring off list", -300, undefined, "OFF LIST · 1"],
        ])
        // The Off list hidden.
        expect(
          drawn(yield* sceneFor(graph, ringed, false)).map(([id]) => id)
        ).toEqual([
          "band 1%",
          "band 5%",
          "band hole",
          "ring 5%",
          "ring 1%",
          "ring 1% 1",
        ])
        // Round a holder, no %.
        const ofHolder = {
          ...graph,
          nodes: graph.nodes.map((node) =>
            node.focus ? { ...node, kind: "holder" as const } : node
          ),
        }
        expect(
          (yield* sceneFor(ofHolder, ringed, true)).rings.find(
            ({ id }) => id === "ring 5%"
          )?.label
        ).toBe("5% AND ABOVE · 1")
      })
  )

  it.effect("says so on an empty band's ring, drawn with the other's", () =>
    Effect.gen(function* () {
      const ringed: Layout = {
        ...layout,
        rings: [
          { ring: "5%", radius: 150, empty: true },
          { ring: "1%", radius: 250 },
        ],
      }
      const ones = {
        ...graph,
        nodes: graph.nodes.filter(({ band, focus }) => focus || band === "1%"),
      }
      const { rings } = yield* sceneFor(ones, ringed, false)
      expect(
        rings.flatMap(({ id, label, note }) =>
          id.startsWith("ring") ? [[id, label, note]] : []
        )
      ).toEqual([
        ["ring 5%", "5% AND ABOVE · 0 · 0.00%", "No holder in this band"],
        ["ring 1%", "1% TO 5% · 1 · 12.34%", undefined],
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
    const at = (shape: "circle" | "diamond", zoom: number) =>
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

  it("prints a code inside from 10 px, and a square's from 16", () => {
    const node = {
      code: "CP",
      radius: 5,
      minRadius: 0,
      shape: "diamond" as const,
    }
    expect(codePrinted(node, 1.99)).toBe(false)
    expect(codePrinted(node, 2)).toBe(true)
    expect(codePrinted({ ...node, code: undefined }, 4)).toBe(false)
    const square = { ...node, code: "BSDE", shape: "square" as const }
    expect(codePrinted(square, 3.19)).toBe(false)
    expect(codePrinted(square, 3.2)).toBe(true)
  })

  it("labels the labelled and the active, unless its code is printed, and the searched always", () => {
    const stock = {
      id: "a",
      code: "BSDE",
      label: "BSDE",
      labelled: true,
      radius: 12,
      minRadius: 0,
      shape: "diamond" as const,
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
      shape: "circle" as const,
    }
    expect(labelOpacity(other, 1, { active: 0.3, searched: 0 })).toBe(0.3)
    expect(labelOpacity(other, 1, { active: 0.3, searched: 0.6 })).toBe(0.6)
    const labelled = { ...other, labelled: true }
    expect(labelOpacity(labelled, 1, { active: 0.3, searched: 0 })).toBe(1)
    // A satellite named as it is shown round what it circles.
    const shown = { active: 0, searched: 0, revealed: 0.4 }
    expect(labelOpacity(other, 1, shown)).toBe(0)
    expect(labelOpacity({ ...other, named: true }, 1, shown)).toBe(0.4)
  })
})
