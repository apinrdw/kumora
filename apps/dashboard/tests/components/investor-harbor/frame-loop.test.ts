// @vitest-environment happy-dom
import { Effect } from "effect"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { jumps, makeFrameLoop } from "@/components/investor-harbor/frame-loop"
import type { Scene } from "@/components/investor-harbor/map-scene"

import {
  holdFrames,
  passes,
  prefersReducedMotion,
  releaseFrames,
  SETTLED,
} from "./motion"

const paint = vi.fn<() => void>()
const made = () => Effect.runSync(makeFrameLoop(paint))
let loop = made()

beforeEach(() => {
  holdFrames()
  paint.mockClear()
  loop = made()
})
afterEach(() => {
  Effect.runSync(loop.destroy)
  releaseFrames()
})

// A tween, and how far along it was each time it stepped.
const tween = (ms: number, label?: () => void) => {
  const of = Effect.runSync(loop.tween(ms))
  const steps: Array<number> = []
  return {
    steps,
    start: (jump?: boolean) =>
      Effect.runSync(
        of.start((done) => {
          steps.push(done)
          label?.()
          Effect.runSync(loop.paint)
        }, jump)
      ),
    stop: () => Effect.runSync(of.stop),
  }
}

test("steps from 0 to 1, slowing, then runs no frame", () => {
  const { steps, start } = tween(200)
  start()
  expect(steps).toEqual([])
  passes(SETTLED)
  expect(steps[0]).toBe(0)
  expect(steps.at(-1)).toBe(1)
  expect(steps).toEqual([...steps].sort((a, b) => a - b))
  expect(steps.filter((done) => done === 1)).toHaveLength(1)
  const halfway = steps[Math.floor(steps.length / 2)]
  expect(halfway).toBeGreaterThan(0.75)
  expect(vi.getTimerCount()).toBe(0)
})

test("paints once a frame, after every tween has stepped", () => {
  const order: Array<string> = []
  paint.mockImplementation(() => order.push("paint"))
  tween(200, () => order.push("places")).start()
  tween(200, () => order.push("viewport")).start()
  passes(32)
  expect(order).toEqual([
    "places",
    "viewport",
    "paint",
    "places",
    "viewport",
    "paint",
  ])
  paint.mockReset()
})

test("a longer tween goes on when a shorter one is done or stopped", () => {
  const short = tween(50)
  const stopped = tween(400)
  const long = tween(400)
  for (const each of [short, stopped, long]) each.start()
  passes(120)
  stopped.stop()
  const { length } = stopped.steps
  passes(SETTLED)
  expect(short.steps.at(-1)).toBe(1)
  expect(stopped.steps).toHaveLength(length)
  expect(long.steps.at(-1)).toBe(1)
})

test("a start replaces the one before it", () => {
  const { steps, start } = tween(200)
  start()
  passes(160)
  const { length } = steps
  start()
  passes(16)
  expect(steps[length]).toBeLessThan(steps[length - 1] ?? NaN)
  passes(SETTLED)
  expect(steps.filter((done) => done === 1)).toHaveLength(1)
})

test("one started while the page is held up still starts near its beginning", () => {
  const frames: Array<FrameRequestCallback> = []
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((frame) =>
    frames.push(frame)
  )
  tween(5_000).start()
  frames.shift()?.(0)
  const late = tween(200)
  late.start()
  frames.shift()?.(500)
  expect(late.steps).toHaveLength(1)
  expect(late.steps[0]).toBeLessThan(0.5)
  frames.shift()?.(700)
  expect(late.steps.at(-1)).toBe(1)
  vi.restoreAllMocks()
})

test("a jump, or reduced motion, steps to the end at once, and paints", () => {
  const { steps, start } = tween(200)
  start()
  passes(50)
  steps.length = 0
  start(true)
  expect(steps).toEqual([1])
  passes(SETTLED)
  expect(steps).toEqual([1])
  prefersReducedMotion(true)
  paint.mockClear()
  start()
  expect(steps).toEqual([1, 1])
  expect(paint).toHaveBeenCalledTimes(1)
})

test("paints at once outside a step", () => {
  Effect.runSync(loop.paint)
  expect(paint).toHaveBeenCalledTimes(1)
})

test("a run steps by the time since the last frame until it ends, then runs no frame", () => {
  const run = Effect.runSync(loop.run)
  const steps: Array<number> = []
  const begin = () => Effect.runSync(run.start((ms) => steps.push(ms) < 4))
  begin()
  // Started again as it runs, it only goes on.
  passes(20)
  begin()
  passes(SETTLED)
  expect(steps).toEqual([16, 16, 16, 16])
  expect(vi.getTimerCount()).toBe(0)
  expect(run.running()).toBe(false)
  begin()
  expect(run.running()).toBe(true)
  Effect.runSync(run.stop)
  passes(SETTLED)
  expect(steps).toHaveLength(4)
})

test("a run's step is never longer than a held-up page's, and paints once with the tweens'", () => {
  const frames: Array<FrameRequestCallback> = []
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((frame) =>
    frames.push(frame)
  )
  const steps: Array<number> = []
  const run = Effect.runSync(loop.run)
  Effect.runSync(
    run.start((ms) => {
      steps.push(ms)
      Effect.runSync(loop.paint)
      return true
    })
  )
  tween(200).start()
  frames.shift()?.(0)
  expect(paint).toHaveBeenCalledTimes(1)
  frames.shift()?.(500)
  expect(steps).toEqual([16, 32])
  vi.restoreAllMocks()
})

// A scene of so many nodes, of which the limits read nothing else.
const sized = (size: number): Scene => ({
  rings: [],
  nodes: Array.from({ length: size }, (_, at) => ({
    id: `${at}`,
    x: at,
    y: 0,
    radius: 10,
    minRadius: 0,
    shape: "circle" as const,
    look: "filled",
    color: "red",
    code: undefined,
    label: "",
    lines: [""],
    labelled: false,
    focus: false,
    opens: false,
    hangs: undefined,
    text: "",
  })),
  links: [],
})

test.for([
  ["glide", 300],
  ["emphasis", 700],
  ["fade", 700],
] as const)(
  "a %s jumps when the old or the new scene has more than %i nodes",
  ([kind, most]) => {
    const over = (was: number, now: number) =>
      Effect.runSync(jumps(sized(was), sized(now), kind))
    expect(over(most, most)).toBe(false)
    expect(over(most + 1, 1)).toBe(true)
    expect(over(1, most + 1)).toBe(true)
  }
)
