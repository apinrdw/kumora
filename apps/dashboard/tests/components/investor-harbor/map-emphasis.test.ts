import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  blend,
  emphasisOf,
  linkOpacity,
  linkRaise,
  labelFactor,
  REST,
  loweredBy,
} from "@/components/investor-harbor/map-emphasis"
import type {
  Scene,
  SceneLink,
  SceneNode,
} from "@/components/investor-harbor/map-scene"

const node = (id: string): SceneNode => ({
  id,
  x: 0,
  y: 0,
  radius: 5,
  minRadius: 0,
  shape: "circle" as const,
  look: "filled",
  color: "red",
  code: undefined,
  label: id,
  lines: [id],
  labelled: false,
  focus: false,
  opens: false,
  hangs: undefined,
  text: id,
})
const link = (source: string, target: string): SceneLink => ({
  id: `${source}-${target}`,
  source,
  target,
  width: 1,
  opacity: 0.5,
  dashed: false,
})
// A holder of two stocks, one of them another's too.
const scene: Scene = {
  rings: [],
  nodes: ["centre", "one", "two", "far"].map(node),
  links: [link("centre", "one"), link("centre", "two"), link("two", "far")],
}
const at = (active: string | null, searched?: string) =>
  emphasisOf(scene, { active, searched })

describe("emphasisOf", () => {
  it.effect(
    "raises the node and its links, keeps their other ends, and lowers the rest",
    () =>
      Effect.gen(function* () {
        const { nodes, links } = yield* at("two")
        expect(Object.fromEntries(nodes)).toEqual({ two: 1, one: -1 })
        expect(Object.fromEntries(links)).toEqual({
          "centre-two": 1,
          "two-far": 1,
          "centre-one": -1,
        })
      })
  )

  it.effect(
    "follows a selected node until one is hovered, rings it, and never lowers it",
    () =>
      Effect.gen(function* () {
        const chosen = yield* emphasisOf(scene, {
          active: null,
          searched: undefined,
          selected: "far",
        })
        expect(Object.fromEntries(chosen.nodes)).toEqual({
          far: 1,
          one: -1,
          centre: -1,
        })
        expect(Object.fromEntries(chosen.selected)).toEqual({ far: 1 })
        expect(chosen.active).toEqual(REST.active)
        const over = yield* emphasisOf(scene, {
          active: "one",
          searched: undefined,
          selected: "far",
        })
        expect(over.nodes.get("one")).toBe(1)
        expect(over.nodes.has("far")).toBe(false)
        expect(Object.fromEntries(over.selected)).toEqual({ far: 1 })
      })
  )

  it.effect(
    "keeps the selected node's links drawn while another is hovered",
    () =>
      Effect.gen(function* () {
        const over = yield* emphasisOf(scene, {
          active: "one",
          searched: undefined,
          selected: "far",
        })
        expect(Object.fromEntries(over.links)).toEqual({
          "centre-one": 1,
          "two-far": 1,
          "centre-two": -1,
        })
        // Only the hovered one's other ends stay as they are.
        expect(Object.fromEntries(over.nodes)).toEqual({ one: 1, two: -1 })
      })
  )

  it.effect("is at rest with no node, and with one the map doesn't draw", () =>
    Effect.gen(function* () {
      expect(yield* at(null)).toEqual(REST)
      expect(yield* at("gone", "gone too")).toEqual(REST)
    })
  )

  it.effect(
    "follows a searched node until one is hovered, and never lowers it",
    () =>
      Effect.gen(function* () {
        expect(Object.fromEntries((yield* at(null, "far")).nodes)).toEqual({
          far: 1,
          centre: -1,
          one: -1,
        })
        const both = yield* at("one", "far")
        expect(Object.fromEntries(both.nodes)).toEqual({ one: 1, two: -1 })
        expect([...both.active]).toEqual([["one", 1]])
        expect([...both.searched]).toEqual([["far", 1]])
      })
  )
})

describe("blend", () => {
  it.effect(
    "goes from one emphasis to another, and drops what comes to rest",
    () =>
      Effect.gen(function* () {
        const from = yield* at("one")
        const to = yield* at("far")
        const half = yield* blend(from, to, 0.5)
        expect(Object.fromEntries(half.nodes)).toEqual({
          centre: -0.5,
          two: -0.5,
        })
        expect(Object.fromEntries(half.active)).toEqual({ one: 0.5, far: 0.5 })
        expect(yield* blend(half, to, 1)).toEqual(to)
        expect(yield* blend(half, REST, 1)).toEqual(REST)
      })
  )
})

describe("how an emphasis is drawn", () => {
  const own = { opacity: 0.65 }
  const beyond = { opacity: 0.48 }
  const offList = { opacity: 0.4 }

  it("keeps the focus's own link over one beyond, and that over the Off list's, raised, at rest and lowered", () => {
    for (const weight of [-1, -0.5, 0, 0.5, 1]) {
      const [held, far, left] = [own, beyond, offList].map((each) =>
        linkOpacity(each, weight)
      )
      expect(held).toBeGreaterThan(far ?? NaN)
      expect(far).toBeGreaterThan(left ?? NaN)
    }
    expect(linkOpacity(beyond, 0)).toBe(0.48)
  })

  it("raises an Off list link short of any other raised", () => {
    expect(linkOpacity(offList, 1)).toBeGreaterThan(0.4)
    expect(linkOpacity(offList, 1)).toBeLessThan(linkOpacity(own, 1))
  })

  it("widens a raised link only", () => {
    expect([-1, 0, 1].map(linkRaise)).toEqual([0, 0, 1])
  })

  it("lowers a lowered dot only, and fades its label", () => {
    expect([1, 0, -0.5, -1].map(loweredBy)).toEqual([0, 0, 50, 100])
    expect([1, 0, -1].map(labelFactor)).toEqual([1, 1, 0.25])
  })
})
