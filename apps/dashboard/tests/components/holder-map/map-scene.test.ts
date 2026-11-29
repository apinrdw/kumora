import { describe, expect, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  codePrinted,
  dotRadius,
  labelOpacity,
  linkWidth,
  mapScene,
  type Scene,
  tooltipText,
} from "@/components/holder-map/map-scene"
import type { MapGraph, MapLink, MapNode } from "@/lib/holder-map-graph"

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
  inside: "CP",
  band: "5%",
  origin: "local",
  investorType: "CP",
  stakeHundredths: 1234,
  shares: 1_000_000,
  radius: 10,
  focus: false,
  hop: 1,
  offList: move?.kind === "off list",
  move,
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
    labelled: false,
  }
  const custodian: MapNode = {
    ...stock,
    id: "custodian:YP",
    kind: "custodian",
    hop: 3,
    inside: "YP",
  }
  const link = (
    id: string,
    target: string,
    move: MapLink["move"],
    width = 2
  ): MapLink => ({
    id,
    source: stock.id,
    target,
    band: "5%",
    stakeHundredths: 0,
    width,
    move,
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
        inside: undefined,
        labelled: false,
      },
      { ...holder(undefined), id: "holder:ONE", band: "1%", origin: "foreign" },
      custodian,
    ],
    links: [
      link("held", "holder:PERINTIS", "up"),
      link("kept", "holder:ONE", "unchanged"),
      link("through", "custodian:YP", undefined),
      link("left", "holder:LEFT", "off list"),
    ],
  } satisfies MapGraph
  const layout = {
    rings: [],
    positions: Object.fromEntries(
      graph.nodes.map(({ id }, at) => [id, { x: 40 * at, y: at }])
    ),
  }
  const sceneOf = (showOffList: boolean) => mapScene(graph, layout, showOffList)

  it.effect(
    "places each node, coloured by its kind or origin and drawn by its band",
    () =>
      Effect.gen(function* () {
        const { nodes } = yield* sceneOf(true)
        expect(
          nodes.map(({ id, x, y, color, look, code }) => [
            id,
            x,
            y,
            color,
            look,
            code,
          ])
        ).toEqual([
          ["stock:BSDE", 0, 0, "var(--accent-primary)", "filled", "BSDE"],
          ["holder:PERINTIS", 40, 1, "var(--origin-local)", "filled", "CP"],
          [
            "holder:LEFT",
            80,
            2,
            "var(--semantic-neutral)",
            "off list",
            undefined,
          ],
          ["holder:ONE", 120, 3, "var(--origin-foreign)", "outlined", "CP"],
          ["custodian:YP", 160, 4, "var(--semantic-warning)", "filled", "YP"],
        ])
      })
  )

  it.effect(
    "draws the Off list's links under the custodians', under the held",
    () =>
      Effect.gen(function* () {
        const { links } = yield* sceneOf(true)
        expect(
          links.map(({ id, color, opacity, dashed }) => [
            id,
            color,
            opacity,
            dashed,
          ])
        ).toEqual([
          ["left", "var(--semantic-neutral)", 0.5, true],
          ["through", "var(--semantic-warning)", 0.45, false],
          ["held", "var(--semantic-up)", 0.85, false],
          ["kept", "var(--text-muted)", 0.55, false],
        ])
      })
  )

  it.effect(
    "leaves the Off list out while it is hidden, and a node not laid out",
    () =>
      Effect.gen(function* () {
        const hidden = yield* sceneOf(false)
        expect(hidden.nodes.map(({ id }) => id)).not.toContain("holder:LEFT")
        expect(hidden.links.map(({ id }) => id)).not.toContain("left")
        const partial = yield* mapScene(
          graph,
          { rings: [], positions: { "stock:BSDE": { x: 0, y: 0 } } },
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
      const all = yield* mapScene(graph, ringed, true)
      expect(all.rings.map(({ id, x, y, label }) => [id, x, y, label])).toEqual(
        [
          ["ring 5%", 0, -100, "5% and above"],
          ["ring 1%", 0, -180, "1% to 5%"],
          ["ring off list", 0, -260, "Off list"],
        ]
      )
      expect(labels(yield* mapScene(graph, ringed, false))).toEqual([
        "5% and above",
        "1% to 5%",
      ])
      // Its label is drawn clear of the largest of its dots.
      const five = graph.nodes.find(({ band }) => band === "5%")!
      const sized = (id: string, radius: number) => ({ ...five, id, radius })
      const { rings } = yield* mapScene(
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
      expect(labels(yield* mapScene(fewer, ringed, true))).toEqual([
        "5% and above",
        "Off list",
      ])
    })
  )

  it.effect("names each node with its tooltip", () =>
    Effect.gen(function* () {
      const { nodes } = yield* sceneOf(true)
      expect(nodes[0]?.text).toBe(
        "BSDE\n12.34% held by PT PERINTIS TRINITI PROPERTI TBK"
      )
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

  it("draws a link at least 0.5 px wide, and an Off list one always 1", () => {
    const held = { width: 1, dashed: false }
    const left = { width: 1, dashed: true }
    expect([linkWidth(held, 0.25), linkWidth(held, 4)]).toEqual([0.5, 4])
    expect([linkWidth(left, 0.25), linkWidth(left, 4)]).toEqual([1, 1])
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
