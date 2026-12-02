// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { REST } from "@/components/investor-harbor/map-emphasis"
import {
  mapParts,
  paintRings,
  type Place,
} from "@/components/investor-harbor/map-paint"
import type { SceneRing } from "@/components/investor-harbor/map-scene"

const BARE = { radius: 0, minRadius: 0 }
const RINGS: ReadonlyArray<SceneRing> = [
  { id: "ring 5%", x: 0, y: -100, label: "5% and above", largest: BARE },
  {
    id: "orbit holder:A 0",
    x: 0,
    y: -30,
    around: "holder:A",
    orbit: true,
    label: "",
    largest: BARE,
  },
  {
    id: "orbit stock:TRUE 0",
    x: 0,
    y: -40,
    orbit: true,
    label: "",
    largest: BARE,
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
