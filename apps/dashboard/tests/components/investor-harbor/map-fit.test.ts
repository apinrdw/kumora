import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

import { fitted, revealed } from "@/components/investor-harbor/map-fit"

const SIZE = { width: 800, height: 600 }
const EXTENT = { left: -300, top: -300, right: 300, bottom: 300 }
const dot = (id: string, x: number, y: number) => ({
  id,
  x,
  y,
  radius: 10,
  minRadius: 14,
})
// 24 round a ring that fills the extent.
const RING = Array.from({ length: 24 }, (_, at) =>
  dot(
    `${at}`,
    260 * Math.cos((at / 12) * Math.PI),
    260 * Math.sin((at / 12) * Math.PI)
  )
)
const fitRing = (
  dots: ReadonlyArray<ReturnType<typeof dot>> = RING,
  size = SIZE,
  moved: ReadonlyMap<string, { x: number; y: number }> = new Map()
) => fitted(EXTENT, size, 0, dots, moved)
// The ring with a name of 40 letters under its rightmost dot.
const NAMED = RING.map((each) =>
  each.id === "0"
    ? { ...each, labelled: true, label: "N".repeat(40), code: undefined }
    : each
)

describe("fitted", () => {
  it.effect(
    "zooms out until the names under the dots are inside the frame, and no further",
    () =>
      Effect.gen(function* () {
        const plain = yield* fitRing()
        const shrunk = yield* fitRing(NAMED)
        expect(shrunk.zoom).toBeLessThan(plain.zoom)
        // The dot's centre, and half the name's 320 px.
        const right = shrunk.x + 260 * shrunk.zoom + 160
        expect(right).toBeLessThanOrEqual(SIZE.width)
        expect(shrunk.zoom).toBeGreaterThan(plain.zoom * 0.9)
        // A stock's name is its code, printed in its dot.
        const coded = RING.map((each) => ({
          ...each,
          labelled: true,
          label: "BBCA",
          code: "BBCA",
        }))
        expect(yield* fitRing(coded)).toEqual(plain)
      })
  )

  it.effect("centres what it fits, below what lies over the top", () =>
    Effect.gen(function* () {
      expect(yield* fitted(EXTENT, SIZE, 60, RING, new Map())).toEqual({
        x: 400,
        y: 330,
        zoom: 0.9,
      })
    })
  )

  it.effect("scales up to fill a large frame, as down to fit a small one", () =>
    Effect.gen(function* () {
      expect(yield* fitRing(RING, { width: 3000, height: 1200 })).toEqual({
        x: 1500,
        y: 600,
        zoom: 2,
      })
      expect(yield* fitRing(RING, { width: 300, height: 400 })).toEqual({
        x: 150,
        y: 200,
        zoom: 0.5,
      })
    })
  )

  it.effect(
    "keeps names grown with a large frame's scale inside it, as a small one's",
    () =>
      Effect.gen(function* () {
        // At a zoom of 2 the name is twice its 320 px.
        const large = { width: 1300, height: 1200 }
        const { x, zoom } = yield* fitRing(NAMED, large)
        expect(zoom).toBeLessThan(2)
        expect(x + 260 * zoom + 160 * Math.min(zoom, 2)).toBeLessThanOrEqual(
          large.width
        )
      })
  )

  it.effect("keeps a name in where a drag has its dot", () =>
    Effect.gen(function* () {
      const moved = new Map([["0", { x: 200, y: 0 }]])
      const here = yield* fitRing(NAMED, SIZE, moved)
      const there = yield* fitRing(NAMED)
      expect(here.zoom).toBeGreaterThan(there.zoom)
    })
  )
})

describe("revealed", () => {
  // At the frame's origin, so a dot is on screen where it is.
  const VIEWPORT = { x: 0, y: 0, zoom: 1 }
  const OVER_TOP = 60
  // Where a dot at (x, y) is, revealed: its radius is 14.
  const at = (x: number, y: number, size = SIZE) =>
    Effect.map(revealed(VIEWPORT, size, OVER_TOP, dot("a", x, y)), (to) => [
      x + to.x,
      y + to.y,
    ])

  it.effect.each([
    ["in the middle", 400, 300],
    ["just below what lies over the top", 400, 78],
    ["just inside the left edge", 46, 300],
  ] as const)("moves nothing for a dot %s", ([, x, y]) =>
    Effect.gen(function* () {
      expect(yield* revealed(VIEWPORT, SIZE, OVER_TOP, dot("a", x, y))).toEqual(
        VIEWPORT
      )
    })
  )

  it.effect.each([
    ["the top", [400, 30], [400, 78]],
    ["the left edge", [-100, 400], [46, 400]],
    ["the bottom edge", [150, 700], [150, 554]],
    ["the right edge", [900, 300], [754, 300]],
    ["the frame, off two edges", [900, 700], [754, 554]],
  ] as const)("brings a dot out from %s", ([, [x, y], to]) =>
    Effect.gen(function* () {
      expect(yield* at(x, y)).toEqual(to)
    })
  )

  it.effect("centres a dot too big for the frame", () =>
    Effect.gen(function* () {
      const tiny = { width: 60, height: 120 }
      expect(yield* at(500, 500, tiny)).toEqual([30, 76])
    })
  )
})
