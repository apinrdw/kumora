import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  type Morph,
  morphOf,
  type Shown,
} from "@/components/investor-harbor/map-morph"
import type {
  Scene,
  SceneLink,
  SceneNode,
} from "@/components/investor-harbor/map-scene"

const node = (id: string, x: number, y = 0): SceneNode => ({
  id,
  x,
  y,
  radius: 10,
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
  id: `${source}->${target}`,
  source,
  target,
  width: 1,
  opacity: 1,
  dashed: false,
})

// A's map: B and C round it. B's map: A and D round it, A far off.
const FIRST: Scene = {
  rings: [],
  nodes: [node("a", 0), node("b", 100), node("c", -100)],
  links: [link("a", "b"), link("a", "c")],
}
const SECOND: Scene = {
  rings: [],
  nodes: [node("b", 0), node("a", 0, 80), node("d", 40)],
  links: [link("b", "a"), link("b", "d")],
}
const REST: Shown = {
  places: new Map([
    ["a", { x: 0, y: 0 }],
    ["b", { x: 100, y: 0 }],
    ["c", { x: -100, y: 0 }],
  ]),
  presence: new Map(),
}
const ids = (parts: ReadonlyArray<{ id: string }>) => parts.map(({ id }) => id)
const presences = ({ presence }: Shown) => Object.fromEntries(presence)
const half = (morph: Morph) => morph.at(0.5)

describe("morphOf", () => {
  it.effect("moves a node of both scenes, by id, from where it is shown", () =>
    Effect.gen(function* () {
      const morph = yield* morphOf(FIRST, REST, SECOND)
      expect(morph.at(0).places.get("a")).toEqual({ x: 0, y: 0 })
      expect(half(morph).places.get("a")).toEqual({ x: 0, y: 40 })
      expect(half(morph).places.get("b")).toEqual({ x: 50, y: 0 })
      expect(half(morph).presence.has("a")).toBe(false)
    })
  )

  it.effect("fades an arrival in where it is to be", () =>
    Effect.gen(function* () {
      const morph = yield* morphOf(FIRST, REST, SECOND)
      expect(morph.at(0).places.get("d")).toEqual({ x: 40, y: 0 })
      expect(morph.at(0).presence.get("d")).toBe(0)
      expect(half(morph).places.get("d")).toEqual({ x: 40, y: 0 })
      expect(half(morph).presence.get("d")).toBe(0.5)
    })
  )

  it.effect("grows an arrival out of what it hangs on, as that moves", () =>
    Effect.gen(function* () {
      // D hangs on B, which glides, and E on D, which arrives too.
      const grown: Scene = {
        ...SECOND,
        nodes: [
          node("b", 0),
          { ...node("e", 80), hangs: "d" },
          node("a", 0, 80),
          { ...node("d", 40), hangs: "b" },
        ],
      }
      const morph = yield* morphOf(FIRST, REST, grown, true)
      expect(morph.at(0).places.get("d")).toEqual({ x: 100, y: 0 })
      expect(morph.at(0).places.get("e")).toEqual({ x: 100, y: 0 })
      expect(half(morph).places.get("d")).toEqual({ x: 70, y: 0 })
      expect(half(morph).places.get("e")).toEqual({ x: 90, y: 0 })
      expect(half(morph).places.get("a")).toEqual({ x: 0, y: 40 })
      expect(half(morph).presence.get("e")).toBe(0.5)
      expect(morph.at(1).places.get("e")).toEqual({ x: 80, y: 0 })
      // Not where nothing is said to grow, as on the Off list's toggle.
      const faded = yield* morphOf(FIRST, REST, grown)
      expect(half(faded).places.get("d")).toEqual({ x: 40, y: 0 })
    })
  )

  it.effect("opens a map out of its focus", () =>
    Effect.gen(function* () {
      const opened: Scene = {
        ...FIRST,
        nodes: FIRST.nodes.map((each) =>
          each.id === "a" ? each : { ...each, hangs: "a" }
        ),
      }
      const nothing: Scene = { rings: [], nodes: [], links: [] }
      const unshown: Shown = { places: new Map(), presence: new Map() }
      const morph = yield* morphOf(nothing, unshown, opened, true)
      expect(morph.change).toBe("glide")
      expect(Object.fromEntries(half(morph).places)).toEqual({
        a: { x: 0, y: 0 },
        b: { x: 50, y: 0 },
        c: { x: -50, y: 0 },
      })
      expect(half(morph).presence.get("a->b")).toBe(0.5)
    })
  )

  it.effect("fades a leaver out where it is", () =>
    Effect.gen(function* () {
      const morph = yield* morphOf(FIRST, REST, SECOND)
      expect(ids(morph.leaving.nodes)).toEqual(["c"])
      expect(half(morph).places.get("c")).toEqual({ x: -100, y: 0 })
      expect(half(morph).presence.get("c")).toBe(0.5)
    })
  )

  it.effect(
    "keeps a link of both, whichever its source, and fades the rest",
    () =>
      Effect.gen(function* () {
        const morph = yield* morphOf(FIRST, REST, SECOND)
        expect(ids(morph.leaving.links)).toEqual(["a->c"])
        expect(presences(half(morph))).toEqual({
          c: 0.5,
          d: 0.5,
          "a->c": 0.5,
          "b->d": 0.5,
        })
      })
  )

  it.effect("ends at the new scene, with nothing fading or leaving", () =>
    Effect.gen(function* () {
      const end = (yield* morphOf(FIRST, REST, SECOND)).at(1)
      expect(Object.fromEntries(end.places)).toEqual({
        a: { x: 0, y: 80 },
        b: { x: 0, y: 0 },
        d: { x: 40, y: 0 },
      })
      expect(presences(end)).toEqual({})
    })
  )

  it.effect("ends where the new scene has each node, to the last bit", () =>
    Effect.gen(function* () {
      const to = { x: 0.3, y: 2.3 }
      const moved = [{ ...node("a", to.x), y: to.y }]
      const before: Scene = { rings: [], nodes: [node("a", 0)], links: [] }
      const scene: Scene = { rings: [], nodes: moved, links: [] }
      const shown = new Map([["a", { x: 1.1, y: -7.7 }]])
      const rest = { places: shown, presence: new Map<string, number>() }
      const end = (yield* morphOf(before, rest, scene)).at(1)
      expect(end.places.get("a")).toEqual(to)
      // So what is hidden next only fades.
      const none: Scene = { rings: [], nodes: [], links: [] }
      expect((yield* morphOf(scene, end, scene)).change).toBe("none")
      expect((yield* morphOf(scene, end, none)).change).toBe("fade")
    })
  )

  it.effect("leaves what was not yet in out of sight", () =>
    Effect.gen(function* () {
      const first = yield* morphOf(FIRST, REST, SECOND)
      const was = {
        rings: [],
        nodes: [...SECOND.nodes, ...first.leaving.nodes],
        links: [...SECOND.links, ...first.leaving.links],
      }
      const back = yield* morphOf(was, first.at(0), FIRST)
      expect(half(back).presence.get("d")).toBe(0)
      expect(half(back).presence.get("b->d")).toBe(0)
      expect(back.change).toBe("none")
    })
  )

  it.effect("tells a glide from a fade, and from no change", () =>
    Effect.gen(function* () {
      const without: Scene = {
        rings: [],
        nodes: FIRST.nodes.filter(({ id }) => id !== "c"),
        links: FIRST.links.filter(({ target }) => target !== "c"),
      }
      expect((yield* morphOf(FIRST, REST, SECOND)).change).toBe("glide")
      expect((yield* morphOf(FIRST, REST, without)).change).toBe("fade")
      expect((yield* morphOf(without, REST, FIRST)).change).toBe("fade")
      expect((yield* morphOf(FIRST, REST, FIRST)).change).toBe("none")
    })
  )

  it.effect("starts a second change from what is shown", () =>
    Effect.gen(function* () {
      const first = yield* morphOf(FIRST, REST, SECOND)
      const shown = first.at(0.25)
      // Back to the first: all it draws is in SECOND or leaving it.
      const was = {
        rings: [],
        nodes: [...SECOND.nodes, ...first.leaving.nodes],
        links: [...SECOND.links, ...first.leaving.links],
      }
      const back = yield* morphOf(was, shown, FIRST)
      const start = back.at(0)
      expect(start.places).toEqual(
        new Map([...shown.places, ["c", { x: -100, y: 0 }]])
      )
      expect(presences(start)).toEqual(presences(shown))
      expect(ids(back.leaving.nodes)).toEqual(["d"])
      expect(ids(back.leaving.links)).toEqual(["b->d"])
      expect(half(back).presence.get("c")).toBe(0.875)
      expect(half(back).presence.get("d")).toBe(0.125)
    })
  )
})
