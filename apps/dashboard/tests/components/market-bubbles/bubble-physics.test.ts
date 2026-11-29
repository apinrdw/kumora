import { StockCode, UNCLASSIFIED } from "@workspace/relay"
import { Effect } from "effect"
import { expect, test } from "vitest"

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
  Effect.runSync(physics.retarget(targets, ROOM))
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
    const none = Effect.runSync(physics.retarget([target(codeOf(99), 1)], room))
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
    physics.retarget([target(codeOf(1), 11), target(codeOf(2), 21)], ROOM)
  )
  steps(physics, 1)
  expect(gone.leaving).toBe(true)
  expect(gone.r).toBeGreaterThan(0)
  expect(gone.r).toBeLessThan(was)
  steps(physics, 120)
  expect([...physics.bodies.keys()]).toEqual([codeOf(1), codeOf(2)])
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
