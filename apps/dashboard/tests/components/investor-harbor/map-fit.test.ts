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
const fit = (
  corner: { width: number; height: number },
  dots: ReadonlyArray<ReturnType<typeof dot>> = RING,
  size = SIZE,
  moved: ReadonlyMap<string, { x: number; y: number }> = new Map()
) => fitted(EXTENT, size, { top: 0, corner }, dots, moved)

// The dots with a pixel in the corner.
const under = (
  { x, y, zoom }: { x: number; y: number; zoom: number },
  corner: { width: number; height: number },
  size = SIZE
) =>
  RING.filter((each) => {
    const radius = Math.max(14, 10 * zoom)
    return (
      x + each.x * zoom - radius < corner.width &&
      y + each.y * zoom + radius > size.height - corner.height
    )
  }).map(({ id }) => id)

describe("fitted", () => {
  it.effect(
    "zooms out until the names under the dots are inside the frame, and no further",
    () =>
      Effect.gen(function* () {
        const corner = { width: 0, height: 0 }
        const plain = yield* fit(corner)
        // A name of 40 letters, 320 px, under the rightmost dot.
        const named = RING.map((each) =>
          each.id === "0"
            ? {
                ...each,
                labelled: true,
                label: "N".repeat(40),
                code: undefined,
              }
            : each
        )
        const shrunk = yield* fit(corner, named)
        expect(shrunk.zoom).toBeLessThan(plain.zoom)
        // The dot's centre, and half the name's 192 px.
        const right = shrunk.x + 260 * shrunk.zoom + 96
        expect(right).toBeLessThanOrEqual(SIZE.width)
        expect(shrunk.zoom).toBeGreaterThan(plain.zoom * 0.9)
        // A stock's name is its code, printed in its dot.
        const coded = RING.map((each) => ({
          ...each,
          labelled: true,
          label: "BBCA",
          code: "BBCA",
        }))
        expect(yield* fit(corner, coded)).toEqual(plain)
      })
  )

  it.effect("centres what it fits, below what lies over the top", () =>
    Effect.gen(function* () {
      expect(
        yield* fitted(
          EXTENT,
          SIZE,
          { top: 60, corner: { width: 0, height: 0 } },
          RING,
          new Map()
        )
      ).toEqual({ x: 400, y: 330, zoom: 0.9 })
    })
  )

  it.effect("stays centred where no dot is under the corner", () =>
    Effect.gen(function* () {
      expect(yield* fit({ width: 90, height: 90 })).toEqual({
        x: 400,
        y: 300,
        zoom: 1,
      })
    })
  )

  it.effect("moves aside of the corner, no smaller than it must be", () =>
    Effect.gen(function* () {
      const corner = { width: 190, height: 280 }
      const whole = { x: 400, y: 300, zoom: 1 }
      expect(under(whole, corner)).not.toEqual([])
      const aside = yield* fit(corner)
      expect(under(aside, corner)).toEqual([])
      expect(aside.zoom).toBe(1)
      expect(aside.x).toBeGreaterThan(400)
    })
  )

  it.effect("moves above a corner where the frame is tall", () =>
    Effect.gen(function* () {
      const tall = { width: 400, height: 900 }
      const corner = { width: 190, height: 280 }
      const above = yield* fit(corner, RING, tall)
      expect(under(above, corner, tall)).toEqual([])
      expect(above.x).toBe(200)
      expect(above.y).toBeLessThan(450)
      expect(above.zoom).toBeCloseTo(400 / 600)
    })
  )

  it.effect("goes under a corner that would take most of the map's scale", () =>
    Effect.gen(function* () {
      const small = { width: 300, height: 300 }
      expect(yield* fit({ width: 190, height: 260 }, RING, small)).toEqual({
        x: 150,
        y: 150,
        zoom: 0.5,
      })
    })
  )

  it.effect("clears a node where a drag has it", () =>
    Effect.gen(function* () {
      const corner = { width: 200, height: 100 }
      const dots = [dot("a", 0, 0)]
      const centred = yield* fit(corner, dots)
      expect(centred).toEqual({ x: 400, y: 300, zoom: 1 })
      const moved = new Map([["a", { x: -260, y: 260 }]])
      const { x, y, zoom } = yield* fit(corner, dots, SIZE, moved)
      expect(x - 260 * zoom - 14 >= 200 || y + 260 * zoom + 14 <= 500).toBe(
        true
      )
    })
  )
})

describe("revealed", () => {
  // At the frame's origin, so a dot is on screen where it is.
  const VIEWPORT = { x: 0, y: 0, zoom: 1 }
  const OVER = { top: 60, corner: { width: 190, height: 280 } }
  // Where a dot at (x, y) is, revealed: its radius is 14.
  const at = (x: number, y: number, size = SIZE, over = OVER) =>
    Effect.map(revealed(VIEWPORT, size, over, dot("a", x, y)), (to) => [
      x + to.x,
      y + to.y,
    ])

  it.effect.each([
    ["in the middle", 400, 300],
    ["just below what lies over the top", 400, 78],
    ["just above the corner", 100, 302],
    ["just beside the corner", 208, 500],
  ] as const)("moves nothing for a dot %s", ([, x, y]) =>
    Effect.gen(function* () {
      expect(yield* revealed(VIEWPORT, SIZE, OVER, dot("a", x, y))).toEqual(
        VIEWPORT
      )
    })
  )

  it.effect.each([
    ["the top", [400, 30], [400, 78]],
    ["the corner, above where that is nearer", [100, 340], [100, 302]],
    ["the corner, beside where that is nearer", [170, 500], [208, 500]],
    ["the left edge, above the corner", [-100, 400], [46, 302]],
    ["the bottom edge, beside the corner", [150, 700], [208, 554]],
    ["the right edge", [900, 300], [754, 300]],
    ["the frame, off two edges", [900, 700], [754, 554]],
  ] as const)("brings a dot out from %s", ([, [x, y], to]) =>
    Effect.gen(function* () {
      expect(yield* at(x, y)).toEqual(to)
    })
  )

  it.effect("goes beside a corner with no room above it", () =>
    Effect.gen(function* () {
      const low = { width: 400, height: 320 }
      expect(yield* at(100, 300, low)).toEqual([208, 274])
    })
  )

  it.effect("goes under a corner with room nowhere else", () =>
    Effect.gen(function* () {
      const small = { width: 230, height: 320 }
      expect(yield* at(-50, 400, small)).toEqual([46, 274])
    })
  )

  it.effect("centres a dot too big for the frame", () =>
    Effect.gen(function* () {
      const tiny = { width: 60, height: 120 }
      expect(yield* at(500, 500, tiny)).toEqual([30, 76])
    })
  )
})
