// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { REST } from "@/components/investor-harbor/map-emphasis"
import {
  mapParts,
  paintNodes,
  paintRings,
  PLACED,
  type Place,
} from "@/components/investor-harbor/map-paint"
import type {
  SceneNode,
  SceneRing,
} from "@/components/investor-harbor/map-scene"

const RINGS: ReadonlyArray<SceneRing> = [
  { id: "ring 5%", x: 0, y: -100, label: "5% and above" },
  {
    id: "orbit holder:A 0",
    x: 0,
    y: -30,
    around: "holder:A",
    orbit: true,
    label: "",
  },
  {
    id: "orbit stock:TRUE 0",
    x: 0,
    y: -40,
    orbit: true,
    label: "",
  },
]

// A map with a circle and a caption for each of `RINGS`.
const drawn = () => {
  const map = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  for (const { id } of RINGS)
    for (const [tag, key] of [
      ["circle", "circle"],
      ["text", "caption"],
    ] as const) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag)
      el.setAttribute(`data-${key}`, id)
      map.append(el)
    }
  return map
}

const centreOf = (map: Element, id: string) => {
  const circle = map.querySelector(`[data-circle="${id}"]`)
  return ["cx", "cy", "r"].map((name) => Number(circle?.getAttribute(name)))
}

describe("paintRings", () => {
  it.effect(
    "draws a band's ring and the focus's orbit round the centre, and an orbit round where its hub is now",
    () =>
      Effect.gen(function* () {
        const map = drawn()
        const parts = yield* mapParts(map)
        const paint = (hub: Place) =>
          paintRings(parts, RINGS, {
            zoom: 1,
            places: new Map([["holder:A", hub]]),
            presence: new Map(),
            emphasis: REST,
          })
        yield* paint({ x: 50, y: 60 })
        expect(centreOf(map, "ring 5%")).toEqual([0, 0, 100])
        expect(centreOf(map, "orbit stock:TRUE 0")).toEqual([0, 0, 40])
        expect(centreOf(map, "orbit holder:A 0")).toEqual([50, 60, 30])
        // Dragged, or on its way in a morph.
        yield* paint({ x: -20, y: 5 })
        expect(centreOf(map, "orbit holder:A 0")).toEqual([-20, 5, 30])
        expect(centreOf(map, "ring 5%")).toEqual([0, 0, 100])
      })
  )
})

const SVG = "http://www.w3.org/2000/svg"

// A labelled holder at (100, 50), its name in the names' group.
const NAMED: SceneNode = {
  id: "holder:A",
  x: 100,
  y: 50,
  radius: 10,
  minRadius: 6,
  shape: "circle",
  look: "filled",
  color: "var(--origin-local)",
  code: undefined,
  label: "PT A",
  lines: ["PT A"],
  labelled: true,
  focus: false,
  opens: true,
  hangs: undefined,
  text: "PT A",
}

const named = () => {
  const map = document.createElementNS(SVG, "svg")
  const node = document.createElementNS(SVG, "g")
  node.dataset.node = NAMED.id
  node.append(document.createElementNS(SVG, "svg"))
  const names = document.createElementNS(SVG, "g")
  names.dataset.names = ""
  const label = document.createElementNS(SVG, "g")
  label.dataset.label = NAMED.id
  const box = document.createElementNS(SVG, "svg")
  box.append(document.createElementNS(SVG, "text"))
  label.append(box)
  names.append(label)
  map.append(node, names)
  return { map, names, box }
}

describe("paintNodes", () => {
  // ADR 0144: a frame writes what a browser needn't match style rules
  // for, so the names grow by their `viewBox`, as they are placed.
  it.effect(
    "grows the names with a zoom past 1 by their viewBox, and restyles none",
    () =>
      Effect.gen(function* () {
        const { map, names, box } = named()
        const parts = yield* mapParts(map)
        const paint = (zoom: number) =>
          paintNodes(parts, [NAMED], {
            zoom,
            places: new Map(),
            presence: new Map(),
            emphasis: REST,
          })
        const sideAt = (zoom: number) =>
          Effect.map(paint(zoom), () =>
            Number(box.getAttribute("viewBox")?.split(" ")[2])
          )
        expect(yield* sideAt(1)).toBe(PLACED)
        expect(yield* sideAt(1.5)).toBeCloseTo(PLACED / 1.5, 6)
        expect(yield* sideAt(8)).toBeCloseTo(PLACED / 2, 6)
        expect(names.getAttribute("style") ?? "").toBe("")
      })
  )
})
