// Investor Harbor's labels on the map: each of the focus's own named in full,
// in at most two lines, with its stake under it, and a satellite named only
// while its holder is selected (spec apinrdw/kumora#1053, ticket #1057).
import { describe, expect, it } from "@effect/vitest"
import { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { emphasisOf } from "@/components/investor-harbor/map-emphasis"
import { labelOpacity, mapScene } from "@/components/investor-harbor/map-scene"
import { HolderKey } from "@/domain/holdings"
import type { MapGraph, MapLink, MapNode } from "@/lib/investor-harbor-graph"
import type { InvestorHarborLink } from "@/server/holdings/investor-harbor-schema"

const row = (
  code: string,
  name: string,
  hundredths: number
): InvestorHarborLink => ({
  code: StockCode.make(code),
  band: "5%",
  holder: HolderKey.make(name),
  name,
  percentageHundredths: hundredths,
  shares: 1_000_000,
  origin: "local",
  investorType: "CP",
  move: undefined,
  crossing: undefined,
})

const node = (over: Partial<MapNode> & Pick<MapNode, "id" | "name">) =>
  ({
    kind: "holder",
    issuerName: undefined,
    label: over.name,
    inside: undefined,
    band: "5%",
    origin: "local",
    investorType: "CP",
    holding: undefined,
    stakeHundredths: undefined,
    shares: undefined,
    value: undefined,
    radius: 10,
    focus: false,
    hop: 1,
    offList: false,
    move: undefined,
    owner: undefined,
    ownerOnly: false,
    labelled: true,
    refocus: undefined,
    ...over,
  }) satisfies MapNode as MapNode

const holderOf = (code: string, name: string, hundredths: number) =>
  node({
    id: `holder:${name}`,
    name,
    holding: row(code, name, hundredths),
    stakeHundredths: hundredths,
  })

const link = (source: string, target: string): MapLink => ({
  id: `${source}>${target}`,
  source,
  target,
  band: "5%",
  stakeHundredths: 100,
  width: 1,
  kind: "holding",
  owner: undefined,
  holding: undefined,
})

const sceneOf = (nodes: ReadonlyArray<MapNode>, links: Array<MapLink> = []) => {
  const graph = { key: "test", nodes: [...nodes], links } satisfies MapGraph
  const layout = {
    rings: [],
    orbits: [],
    positions: Object.fromEntries(
      nodes.map(({ id }, at) => [id, { x: 100 * at, y: 0 }])
    ),
  }
  return mapScene(graph, layout, graph)
}

const labelOf = (
  scene: Effect.Success<ReturnType<typeof sceneOf>>,
  id: string
) => {
  const found = scene.nodes.find((each) => each.id === id)
  return found && { lines: found.lines, stake: found.stake }
}

const BBCA = node({
  id: "stock:BBCA",
  kind: "stock",
  name: "BBCA",
  inside: "BBCA",
  hop: 0,
  focus: true,
  band: undefined,
})

describe("a label on the map", () => {
  it.effect(
    "names a holder in full, in two lines where it is long, with its stake under it",
    () =>
      Effect.gen(function* () {
        const scene = yield* sceneOf([
          BBCA,
          holderOf("BBCA", "PT DWIMURIA INVESTAMA ANDALAN", 5494),
          holderOf("BBCA", "ANTHONI SALIM", 177),
        ])
        expect(labelOf(scene, "holder:PT DWIMURIA INVESTAMA ANDALAN")).toEqual({
          lines: ["PT DWIMURIA", "INVESTAMA ANDALAN"],
          stake: "54.94%",
        })
        expect(labelOf(scene, "holder:ANTHONI SALIM")).toEqual({
          lines: ["ANTHONI SALIM"],
          stake: "1.77%",
        })
      })
  )

  it.effect(
    "never cuts a name, however long: two lines, as even as its words allow",
    () =>
      Effect.gen(function* () {
        const name =
          "DJS HARI TUA BADAN PENYELENGGARA JAMINAN SOSIAL KETENAGAKERJAAN"
        const scene = yield* sceneOf([BBCA, holderOf("BBCA", name, 120)])
        expect(labelOf(scene, `holder:${name}`)?.lines).toEqual([
          "DJS HARI TUA BADAN PENYELENGGARA",
          "JAMINAN SOSIAL KETENAGAKERJAAN",
        ])
      })
  )

  it.effect("names a holder focus's stock by its code and issuer", () =>
    Effect.gen(function* () {
      const focus = node({
        id: "holder:DWIMURIA",
        name: "PT DWIMURIA INVESTAMA ANDALAN",
        hop: 0,
        focus: true,
        band: undefined,
      })
      const stock = node({
        id: "stock:BBCA",
        kind: "stock",
        name: "BBCA",
        issuerName: "Bank Central Asia Tbk",
        inside: "BBCA",
        holding: row("BBCA", focus.name, 5494),
        stakeHundredths: 5494,
      })
      const scene = yield* sceneOf([focus, stock])
      expect(labelOf(scene, "stock:BBCA")).toEqual({
        lines: ["BBCA Bank", "Central Asia Tbk"],
        stake: "54.94%",
      })
    })
  )

  it.effect("names a custodian focus's holder with the stock it holds", () =>
    Effect.gen(function* () {
      const focus = node({
        id: "custodian:SQ",
        kind: "custodian",
        name: "BCA SEKURITAS",
        inside: "SQ",
        hop: 0,
        focus: true,
        band: undefined,
      })
      const scene = yield* sceneOf([focus, holderOf("TOWR", "SARANA", 745)])
      expect(labelOf(scene, "holder:SARANA")?.stake).toBe("TOWR · 7.45%")
    })
  )

  it.effect("gives the focus and a satellite no stake", () =>
    Effect.gen(function* () {
      const satellite = node({
        id: "stock:SSIA",
        kind: "stock",
        name: "SSIA",
        inside: "SSIA",
        hop: 2,
        band: undefined,
        holding: row("SSIA", "PT DWIMURIA INVESTAMA ANDALAN", 1024),
        stakeHundredths: 1024,
        labelled: false,
      })
      const scene = yield* sceneOf([
        BBCA,
        holderOf("BBCA", "PT DWIMURIA INVESTAMA ANDALAN", 5494),
        satellite,
      ])
      expect(labelOf(scene, "stock:BBCA")).toEqual({
        lines: ["BBCA"],
        stake: undefined,
      })
      expect(labelOf(scene, "stock:SSIA")?.stake).toBeUndefined()
    })
  )
})

describe("a satellite's name", () => {
  const hub = holderOf("BBCA", "PT DWIMURIA INVESTAMA ANDALAN", 5494)
  const satellite = node({
    id: "stock:SSIA",
    kind: "stock",
    name: "SURYA SEMESTA INTERNUSA",
    hop: 2,
    band: undefined,
    labelled: false,
  })
  const shownOf = Effect.fnUntraced(function* (picked: {
    active?: string
    selected?: string
  }) {
    const scene = yield* sceneOf(
      [BBCA, hub, satellite],
      [link(hub.id, BBCA.id), link(hub.id, satellite.id)]
    )
    const emphasis = yield* emphasisOf(scene, {
      active: picked.active ?? null,
      searched: undefined,
      selected: picked.selected,
    })
    const drawn = scene.nodes.find(({ id }) => id === satellite.id)
    if (drawn === undefined) return yield* Effect.die("not drawn")
    return {
      // Its dot, and its name.
      dot: emphasis.revealed.get(satellite.id) ?? 0,
      name: labelOpacity(drawn, 1, {
        active: emphasis.active.get(satellite.id) ?? 0,
        searched: 0,
        named: emphasis.named.get(satellite.id) ?? 0,
      }),
    }
  })

  it.effect("is hidden at rest and while its holder is hovered", () =>
    Effect.gen(function* () {
      expect(yield* shownOf({})).toEqual({ dot: 0, name: 0 })
      expect(yield* shownOf({ active: hub.id })).toEqual({ dot: 1, name: 0 })
    })
  )

  it.effect("shows while its holder is selected", () =>
    Effect.gen(function* () {
      expect(yield* shownOf({ selected: hub.id })).toEqual({ dot: 1, name: 1 })
    })
  )
})
