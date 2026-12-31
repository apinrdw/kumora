import { StockCode, UNCLASSIFIED, type SectorName } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test, vi } from "vitest"

import {
  makeBubblePhysics,
  type Body,
  type BubblePhysics,
  type BubbleTarget,
  type Held,
} from "@/components/market-bubbles/bubble-physics"

const ROOM = { width: 600, height: 400 }
const codeOf = (index: number) =>
  StockCode.make(`AA${String.fromCharCode(65 + index / 26, 65 + (index % 26))}`)

const target = (code: StockCode, size: number): BubbleTarget => ({
  code,
  sector: UNCLASSIFIED,
  tone: 0,
  figures: {
    code,
    value: size,
    volume: 1,
    frequency: 1,
    buyValue: 0,
    sellValue: 0,
    buySellDelta: 0,
    change: undefined,
    dayChange: undefined,
    last: 100,
    size,
  },
  labels: { metric: "", size: "" },
})

// `count` bubbles of mixed sizes, stepped until they have long been at rest.
const settled = (count: number) => {
  const physics = Effect.runSync(makeBubblePhysics)
  const targets = Array.from({ length: count }, (_, index) =>
    target(codeOf(index), 1 + (index % 7) * 10)
  )
  Effect.runSync(physics.retarget(targets, ROOM, "value"))
  steps(physics, 600)
  return physics
}

const steps = (physics: BubblePhysics, count: number, held?: Held) => {
  for (let step = 0; step < count; step++)
    Effect.runSync(physics.step(ROOM, { hovered: undefined, held }))
}

// How far two bodies overlap, in px; negative is the room between them.
const overlap = (a: Body, b: Body) =>
  a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y)

// Not "no overlap": the pull to a shared anchor outweighs a frame's two passes
// of collisions, so the bubbles of a crowded sector rest overlapped.
test("two bubbles that joined on one point rest within a pixel of touching", () => {
  const [a, b] = settled(2).bodies.values()
  expect(overlap(a!, b!)).toBeLessThan(1)
})

test("bubbles stay inside the map, under the band of the sector labels", () => {
  const physics = settled(100)
  // One thrown past the top right corner, one past the bottom left.
  Object.assign(physics.bodies.get(codeOf(0))!, { x: 700, y: -50 })
  Object.assign(physics.bodies.get(codeOf(1))!, { x: -50, y: 500 })
  steps(physics, 1)
  for (const { x, y, r } of physics.bodies.values()) {
    expect(x - r).toBeGreaterThanOrEqual(-1e-9)
    expect(x + r).toBeLessThanOrEqual(600 + 1e-9)
    expect(y - r).toBeGreaterThanOrEqual(32 - 1e-9)
    expect(y + r).toBeLessThanOrEqual(400 + 1e-9)
  }
})

test("the dragged bubble never yields, and shoves its neighbours aside", () => {
  const physics = settled(40)
  const code = codeOf(0)
  const dragged = physics.bodies.get(code)!
  // Across the map and past its right edge.
  for (let x = 0; x <= 660; x += 5) {
    steps(physics, 1, { code, x, y: 200 })
    expect(dragged).toMatchObject({ x, y: 200, vx: 0, vy: 0 })
    const neighbours = [...physics.bodies.values()].filter(
      (body) => body.code !== code
    )
    for (const { x: nx } of neighbours) expect(nx).toBeLessThanOrEqual(600)
  }
  // A neighbour between it and others is pressed back a little; none stays
  // under its middle.
  steps(physics, 60, { code, x: 300, y: 200 })
  expect(dragged).toMatchObject({ x: 300, y: 200 })
  const nearest = Math.min(
    ...[...physics.bodies.values()]
      .filter((body) => body !== dragged)
      .map((body) => Math.hypot(body.x - 300, body.y - 200))
  )
  expect(nearest).toBeGreaterThan(dragged.r)
})

test("a released bubble's way home is capped in speed, and gets there", () => {
  const physics = settled(1)
  const [body] = physics.bodies.values()
  const home = { x: body!.x, y: body!.y }
  // Against the right edge, flung up and away.
  Object.assign(body!, { x: 600 - body!.r, vx: 60, vy: -60, returning: 90 })
  for (let step = 0; step < 90; step++) {
    const from = { x: body!.x, y: body!.y }
    steps(physics, 1)
    expect(Math.hypot(body!.x - from.x, body!.y - from.y)).toBeLessThanOrEqual(
      2.5 + 1e-9
    )
  }
  steps(physics, 600)
  expect(body!.x).toBeCloseTo(home.x, 1)
  expect(body!.y).toBeCloseTo(home.y, 1)
})

test("a hidden map's bodies stay where they are, and finite when it shows", () => {
  const physics = settled(30)
  const at = () =>
    [...physics.bodies.values()].map(({ code, x, y, r }) => [code, x, y, r])
  const before = at()
  for (const room of [
    { width: 0, height: 0 },
    { width: 600, height: 32 },
  ]) {
    const none = Effect.runSync(
      physics.retarget([target(codeOf(99), 1)], room, "value")
    )
    const stepped = Effect.runSync(
      physics.step(room, { hovered: undefined, held: undefined })
    )
    expect([none, stepped]).toEqual([false, undefined])
  }
  expect(at()).toEqual(before)
  steps(physics, 60)
  for (const { x, y, r } of physics.bodies.values())
    expect(Number.isFinite(x + y + r)).toBe(true)
})

test("a code that leaves shrinks out, and its body goes", () => {
  const physics = settled(3)
  const gone = physics.bodies.get(codeOf(0))!
  const was = gone.r
  Effect.runSync(
    physics.retarget(
      [target(codeOf(1), 11), target(codeOf(2), 21)],
      ROOM,
      "value"
    )
  )
  steps(physics, 1)
  expect(gone.leaving).toBe(true)
  expect(gone.r).toBeGreaterThan(0)
  expect(gone.r).toBeLessThan(was)
  steps(physics, 120)
  expect([...physics.bodies.keys()]).toEqual([codeOf(1), codeOf(2)])
})

test("a bubble that grows lands on its radius, not a hair under it", () => {
  const physics = settled(1)
  const body = physics.bodies.get(codeOf(0))!
  body.r = body.targetR / 2
  steps(physics, 600)
  expect(body.r).toBe(body.targetR)
})

test("a hovered bubble is drawn 1.7 times its radius, and keeps its place", () => {
  const physics = settled(2)
  const body = physics.bodies.get(codeOf(1))!
  const { x, y, r } = body
  for (let step = 0; step < 120; step++)
    Effect.runSync(physics.step(ROOM, { hovered: body.code, held: undefined }))
  expect(body.shownR).toBeCloseTo(r * 1.7, 1)
  expect(Math.hypot(body.x - x, body.y - y)).toBeLessThan(0.5)
  expect(body.r).toBeCloseTo(r, 3)
})

test("bubbles marked at rest move on as if they had not been", () => {
  const random = vi.spyOn(Math, "random").mockReturnValue(0.3)
  const [marked, left] = [settled(60), settled(60)]
  random.mockRestore()
  const code = codeOf(3)
  for (let frame = 0; frame < 60; frame++)
    Effect.runSync(marked.mark(ROOM, code))
  expect(marked.growing(code)).toBe(false)
  expect(marked.bodies.get(code)!.shownR).toBeGreaterThan(
    marked.bodies.get(code)!.r
  )
  const places = ({ bodies }: BubblePhysics) =>
    [...bodies.values()].map(({ x, y, r }) => ({ x, y, r }))
  expect(places(marked)).toEqual(places(left))
  for (let frame = 0; frame < 30; frame++) {
    Effect.runSync(marked.step(ROOM, { hovered: code, held: undefined }))
    steps(left, 1)
  }
  expect(places(marked)).toEqual(places(left))
})

// 300 bubbles crowd the room until its floor is the code radius, 23.2 px, so
// 1.7 times a small one is short of the lines a hovered bubble shows: the Size
// metric's three-line radius, 42.4 px for Value and 47.2 for Volume.
test.each([
  ["value", 42.4],
  ["volume", 47.2],
] as const)(
  "a hovered small bubble is drawn at the %s metric's three-line radius",
  (metric, threeLine) => {
    const physics = Effect.runSync(makeBubblePhysics)
    const targets = Array.from({ length: 300 }, (_, index) =>
      target(codeOf(index), index === 0 ? 1000 : 1)
    )
    Effect.runSync(physics.retarget(targets, ROOM, metric))
    steps(physics, 120)
    const body = physics.bodies.get(codeOf(1))!
    expect(body.r * 1.7).toBeLessThan(threeLine - 1)
    for (let step = 0; step < 120; step++)
      Effect.runSync(
        physics.step(ROOM, { hovered: body.code, held: undefined })
      )
    expect(body.shownR).toBeCloseTo(threeLine, 1)
  }
)

test("a retarget without room keeps the hovered bubble at the last metric's three lines", () => {
  const physics = Effect.runSync(makeBubblePhysics)
  const targets = Array.from({ length: 300 }, (_, index) =>
    target(codeOf(index), index === 0 ? 1000 : 1)
  )
  Effect.runSync(physics.retarget(targets, ROOM, "value"))
  // A hidden tab's recompute to Frequency changes nothing.
  expect(
    Effect.runSync(physics.retarget(targets, { width: 0, height: 0 }, "freq"))
  ).toBe(false)
  const body = physics.bodies.get(codeOf(1))!
  for (let step = 0; step < 120; step++)
    Effect.runSync(physics.step(ROOM, { hovered: body.code, held: undefined }))
  expect(body.shownR).toBeCloseTo(42.4, 1)
})

// Under reduced motion.
describe("the settled layout", () => {
  const SECTORS: ReadonlyArray<SectorName> = [
    "Energy",
    "Financials",
    "Technology",
    "Healthcare",
    "Industrials",
    UNCLASSIFIED,
  ]
  const WIDE = { width: 1280, height: 720 }
  const still = { hovered: undefined, held: undefined }

  const market = (count: number, scale = (_index: number) => 1) =>
    Array.from({ length: count }, (_, index) => ({
      ...target(
        StockCode.make(
          `A${String.fromCharCode(65 + index / 676, 65 + ((index / 26) % 26), 65 + (index % 26))}`
        ),
        // Skewed, as a market's values are.
        Math.exp(((index * 7) % 20) / 3) * scale(index)
      ),
      sector: SECTORS[index % SECTORS.length]!,
    }))

  const rest = (
    physics: BubblePhysics,
    touch: Parameters<BubblePhysics["rest"]>[1] = still
  ) => Effect.runSync(physics.rest(WIDE, touch))!
  const drawn = (
    targets: ReadonlyArray<BubbleTarget>,
    physics = Effect.runSync(makeBubblePhysics)
  ) => {
    Effect.runSync(physics.retarget(targets, WIDE, "value"))
    rest(physics)
    return physics
  }
  const places = (physics: BubblePhysics) =>
    new Map(
      [...physics.bodies.values()].map(({ code, x, y, r }) => [
        code,
        { x, y, r },
      ])
    )
  const moved = (from: ReturnType<typeof places>, to: typeof from) =>
    [...to].map(([code, { x, y }]) => {
      const was = from.get(code)!
      return Math.hypot(x - was.x, y - was.y)
    })
  const mean = (list: ReadonlyArray<number>) =>
    list.reduce((sum, each) => sum + each, 0) / list.length
  const worstOverlap = (physics: BubblePhysics) => {
    const list = [...physics.bodies.values()]
    let worst = 0
    list.forEach((a, i) => {
      for (const b of list.slice(0, i)) worst = Math.max(worst, overlap(a, b))
    })
    return worst
  }

  test("a recompute's bubbles are at their target sizes and tones, and no frame moves them", () => {
    const targets = market(100)
    const physics = drawn(targets)
    const before = places(physics)
    for (const body of physics.bodies.values()) {
      expect(body.r).toBe(body.targetR)
      expect(body.shownR).toBe(body.targetR)
    }
    for (let frame = 0; frame < 10; frame++) rest(physics)
    expect(places(physics)).toEqual(before)

    drawn(
      targets.map((each) => ({ ...each, tone: 1 })),
      physics
    )
    for (const { tone } of physics.bodies.values()) expect(tone).toBe(1)
  })

  test("bubbles rest apart, by their sector, inside the map", () => {
    const physics = drawn(market(100))
    expect(worstOverlap(physics)).toBeLessThan(1)
    const list = [...physics.bodies.values()]
    for (const { x, y, r } of list) {
      expect(x - r).toBeGreaterThanOrEqual(-1e-9)
      expect(x + r).toBeLessThanOrEqual(1280 + 1e-9)
      expect(y - r).toBeGreaterThanOrEqual(32 - 1e-9)
      expect(y + r).toBeLessThanOrEqual(720 + 1e-9)
    }
    // A bubble is nearer to its own sector's middle than to any other's.
    const middles = SECTORS.map((sector) => {
      const own = list.filter((body) => body.sector === sector)
      return {
        sector,
        x: mean(own.map(({ x }) => x)),
        y: mean(own.map(({ y }) => y)),
      }
    })
    const strays = list.filter((body) => {
      const away = middles.map(({ x, y }) => Math.hypot(body.x - x, body.y - y))
      return middles[away.indexOf(Math.min(...away))]!.sector !== body.sector
    })
    expect(strays.length).toBeLessThanOrEqual(5)
  })

  test("All stays put through a recompute that changes nothing, and nearly through one that changes little", () => {
    const physics = drawn(market(900))
    expect(worstOverlap(physics)).toBeLessThan(4)
    const before = places(physics)
    drawn(market(900), physics)
    expect(places(physics)).toEqual(before)

    drawn(
      market(900, (index) => 1 + (index % 3) / 100),
      physics
    )
    const by = moved(before, places(physics))
    expect(Math.max(...by)).toBeGreaterThan(0)
    expect(mean(by)).toBeLessThan(6)
    expect(worstOverlap(physics)).toBeLessThan(4)
  })

  test("a code joins and leaves within one recompute", () => {
    const targets = market(60)
    const physics = drawn(targets.slice(0, 59))
    drawn(targets, physics)
    const joined = physics.bodies.get(targets[59]!.code)!
    expect(joined.r).toBe(joined.targetR)
    expect(joined.r).toBeGreaterThan(0)
    expect(worstOverlap(physics)).toBeLessThan(1)
    drawn(targets.slice(1), physics)
    expect(physics.bodies.has(targets[0]!.code)).toBe(false)
  })

  test("a code that changes sector is with its new one at the next recompute", () => {
    const targets = market(60)
    const physics = drawn(targets)
    const [first] = targets
    drawn([{ ...first!, sector: "Financials" }, ...targets.slice(1)], physics)
    const at = physics.bodies.get(first!.code)!
    const away = (sector: SectorName) => {
      const own = [...physics.bodies.values()].filter(
        (body) => body !== at && body.sector === sector
      )
      return Math.hypot(
        at.x - mean(own.map(({ x }) => x)),
        at.y - mean(own.map(({ y }) => y))
      )
    }
    expect(away("Financials")).toBeLessThan(away("Energy"))
  })

  test("an active bubble is grown at once, and back at once", () => {
    const physics = drawn(market(40))
    const body = [...physics.bodies.values()].find(({ r }) => r > 30)!
    const before = places(physics)
    rest(physics, { hovered: body.code, held: undefined })
    expect(body.shownR).toBe(body.r * 1.7)
    expect(places(physics)).toEqual(before)
    rest(physics)
    expect(body.shownR).toBe(body.r)
  })

  test("a dragged bubble follows the pointer alone, and is home once let go, a recompute or not", () => {
    const targets = market(40)
    const physics = drawn(targets)
    const before = places(physics)
    const { code } = targets[3]!
    const held = { code, x: 1400, y: 10 }
    rest(physics, { hovered: undefined, held })
    expect(physics.bodies.get(code)).toMatchObject({ x: 1400, y: 10 })
    expect(moved(before, places(physics)).filter((by) => by > 0)).toHaveLength(
      1
    )
    // As a fling leaves it.
    Object.assign(physics.bodies.get(code)!, { vx: 2, vy: 2, returning: 90 })
    rest(physics)
    expect(places(physics)).toEqual(before)
    expect(physics.bodies.get(code)).toMatchObject({
      vx: 0,
      vy: 0,
      returning: 0,
    })

    // A layout settled as it is held is the same as one settled without.
    rest(physics, { hovered: undefined, held })
    Effect.runSync(
      physics.retarget(
        market(40, (index) => 1 + (index % 3)),
        WIDE,
        "value"
      )
    )
    rest(physics, { hovered: undefined, held })
    expect(physics.bodies.get(code)).toMatchObject({ x: 1400, y: 10 })
    rest(physics)
    expect(worstOverlap(physics)).toBeLessThan(1)
    expect(physics.bodies.get(code)!.x).toBeLessThan(1280)
  })

  test("a dragged code that leaves and comes back meanwhile isn't moved by its release", () => {
    const targets = market(40)
    const physics = drawn(targets)
    const { code } = targets[3]!
    rest(physics, { hovered: undefined, held: { code, x: 5, y: 5 } })
    drawn(
      targets.filter((each) => each.code !== code),
      physics
    )
    drawn(targets, physics)
    expect(worstOverlap(physics)).toBeLessThan(1)
  })

  test("the moving map goes on from it, and it from the moving map", () => {
    const physics = drawn(market(60))
    const before = places(physics)
    const liveStep = () => Effect.runSync(physics.step(WIDE, still))
    for (let step = 0; step < 300; step++) liveStep()
    expect(Math.max(...moved(before, places(physics)))).toBeGreaterThan(0)
    rest(physics)
    expect(worstOverlap(physics)).toBeLessThan(1)
  })

  test("a resize settles in the new room, and a hidden map waits", () => {
    const targets = market(60)
    const physics = drawn(targets)
    const before = places(physics)
    expect(
      Effect.runSync(physics.rest({ width: 0, height: 0 }, still))
    ).toBeUndefined()
    expect(places(physics)).toEqual(before)
    const narrow = { width: 390, height: 600 }
    Effect.runSync(physics.retarget(targets, narrow, "value"))
    Effect.runSync(physics.rest(narrow, still))
    for (const { x, y, r } of physics.bodies.values()) {
      expect(x + r).toBeLessThanOrEqual(390 + 1e-9)
      expect(y + r).toBeLessThanOrEqual(600 + 1e-9)
    }
    expect(worstOverlap(physics)).toBeLessThan(1)
  })

  test("the first recompute is one layout, whatever Math.random says", () => {
    const random = vi.spyOn(Math, "random")
    const layouts = [0.1, 0.8].map((value) => {
      random.mockReturnValue(value)
      return places(drawn(market(60)))
    })
    random.mockRestore()
    expect(layouts[0]).toEqual(layouts[1])
  })
})
