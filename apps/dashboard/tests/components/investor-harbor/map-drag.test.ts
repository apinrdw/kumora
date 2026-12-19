// @vitest-environment happy-dom
import { Effect } from "effect"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { makeFrameLoop } from "@/components/investor-harbor/frame-loop"
import { makeDrag } from "@/components/investor-harbor/map-drag"
import type { Place } from "@/components/investor-harbor/map-paint"
import type {
  Scene,
  SceneLink,
  SceneNode,
} from "@/components/investor-harbor/map-scene"

import {
  holdFrames,
  passes,
  prefersReducedMotion,
  releaseFrames,
  SETTLED,
} from "./motion"

const node = (
  id: string,
  x: number,
  hangs: string | undefined = "focus"
): SceneNode => ({
  id,
  x,
  y: 0,
  radius: 10,
  minRadius: 0,
  shape: "circle",
  look: "filled",
  color: "red",
  code: undefined,
  label: id,
  lines: [id],
  labelled: false,
  focus: id === "focus",
  opens: true,
  hangs,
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
// Holder and other hang on the focus, stock on holder, its custodian on it, and
// other holds stock too.
const SCENE: Scene = {
  rings: [],
  nodes: [
    node("focus", 0, undefined),
    node("holder", 100),
    node("other", -100),
    node("stock", 200, "holder"),
    node("custodian", 300, "stock"),
  ],
  links: [
    link("holder", "focus"),
    link("other", "focus"),
    link("holder", "stock"),
    link("other", "stock"),
    link("stock", "custodian"),
  ],
}
const at = (x: number, y = 0): Place => ({ x, y })

const rested = vi.fn<() => void>()
const paint = vi.fn<() => void>()
let scene = SCENE
let base: ReadonlyMap<string, Place> = new Map()
let zoom = 1
const loop = Effect.runSync(makeFrameLoop(paint))
const drag = Effect.runSync(
  makeDrag({
    loop,
    drawn: (): { scene: Scene; places: ReadonlyMap<string, Place> } => ({
      scene,
      places: drag.over(base),
    }),
    zoom: () => zoom,
    changed: () => undefined,
    rested,
  })
)
beforeEach(() => {
  holdFrames()
  rested.mockClear()
  scene = SCENE
  zoom = 1
  base = new Map(SCENE.nodes.map(({ id, x, y }) => [id, { x, y }]))
  Effect.runSync(drag.clear)
})
afterEach(() => {
  Effect.runSync(loop.destroy)
  releaseFrames()
})

const place = (id: string) => drag.over(base).get(id)
const pick = (id: string, from: Place) => {
  const found = scene.nodes.find((each) => each.id === id)
  drag.press(found, from)
  expect(drag.take()).toBe(true)
}
// How far from its layout place a node is drawn, frame by frame, until rest.
const sways = (id: string) => {
  const home = base.get(id)?.x ?? NaN
  const seen: Array<number> = []
  for (let frame = 0; frame < 60; frame++) {
    passes(16)
    seen.push((place(id)?.x ?? NaN) - home)
  }
  return seen
}

test("holds the node where it was pressed, and leaves it where it is dropped", () => {
  pick("other", at(-95, 3))
  drag.carry(at(-45, 33))
  expect(place("other")).toEqual(at(-50, 30))
  drag.drop()
  passes(SETTLED)
  expect(place("other")).toEqual(at(-50, 30))
})

test("stays under the pointer by the same part of its dot at any zoom", () => {
  pick("other", at(-95))
  zoom = 2
  drag.carry(at(0))
  expect(place("other")).toEqual(at(-5))
  // A stock's dot keeps its px from here on out.
  scene = {
    ...SCENE,
    nodes: SCENE.nodes.map((each) => ({ ...each, minRadius: 20 })),
  }
  zoom = 0.5
  drag.carry(at(0))
  expect(place("other")).toEqual(at(-20))
})

test("the whole fan follows on springs, past its place and back to rest", () => {
  pick("holder", at(100))
  drag.carry(at(150))
  expect(place("holder")).toEqual(at(150))
  // Yet to follow.
  expect(place("stock")).toEqual(at(200))
  expect(place("custodian")).toEqual(at(300))
  const seen = sways("stock")
  expect(seen[0]).toBeGreaterThan(0)
  expect(seen[0]).toBeLessThan(25)
  expect(Math.max(...seen)).toBeGreaterThan(50)
  expect(place("stock")).toEqual(at(250))
  expect(place("custodian")).toEqual(at(350))
})

test("what the filters hide of its fan comes with it, to be there once shown", () => {
  const custodian = node("custodian", 300, "stock")
  scene = {
    ...SCENE,
    nodes: SCENE.nodes.filter(({ id }) => id === "focus" || id === "holder"),
    links: [link("holder", "focus")],
    hidden: [node("other", -100), node("stock", 200, "holder"), custodian],
  }
  base = new Map(scene.nodes.map(({ id, x, y }) => [id, { x, y }]))
  pick("holder", at(100))
  drag.carry(at(150))
  drag.drop()
  passes(SETTLED)
  expect([...drag.over(base).keys()]).toEqual(["focus", "holder"])
  scene = SCENE
  base = new Map(SCENE.nodes.map(({ id, x, y }) => [id, { x, y }]))
  expect(place("stock")).toEqual(at(250))
  expect(place("custodian")).toEqual(at(350))
  expect(place("other")).toEqual(at(-100))
})

test("neighbours sway and come home, and the rest stays", () => {
  pick("stock", at(200))
  drag.carry(at(250))
  // Other holds the stock, which hangs on holder: both are its neighbours.
  const seen = sways("other")
  expect(Math.max(...seen)).toBeGreaterThan(1)
  expect(Math.max(...seen)).toBeLessThan(25)
  expect(place("other")).toEqual(at(-100))
  expect(place("holder")).toEqual(at(100))
  expect(place("focus")).toEqual(at(0))
  drag.drop()
  pick("custodian", at(350))
  drag.carry(at(400))
  passes(32)
  expect(place("stock")?.x).not.toBe(250)
  expect(place("other")).toEqual(at(-100))
})

test("the focus moves alone", () => {
  pick("focus", at(0))
  drag.carry(at(50))
  passes(32)
  expect(Object.fromEntries(drag.over(base))).toEqual({
    ...Object.fromEntries(base),
    focus: at(50),
  })
})

test("settles to no frames at rest, held or dropped", () => {
  pick("holder", at(100))
  drag.carry(at(150))
  passes(SETTLED)
  expect(vi.getTimerCount()).toBe(0)
  expect(rested).not.toHaveBeenCalled()
  drag.carry(at(170))
  expect(vi.getTimerCount()).toBe(1)
  drag.drop()
  passes(SETTLED)
  expect(rested).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

test.for(["reduced motion", "the glide limit"])(
  "over %s its fan moves at once and its neighbours stay",
  (why) => {
    if (why === "reduced motion") prefersReducedMotion(true)
    else
      scene = {
        ...SCENE,
        nodes: [
          ...SCENE.nodes,
          ...Array.from({ length: 296 }, (_, n) => node(`more ${n}`, n)),
        ],
      }
    pick("holder", at(100))
    drag.carry(at(150))
    expect(place("stock")).toEqual(at(250))
    expect(place("custodian")).toEqual(at(350))
    expect(place("other")).toEqual(at(-100))
    expect(place("focus")).toEqual(at(0))
    passes(16)
    expect(paint).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }
)

test("reduced motion part of the way brings its springs to rest", () => {
  pick("holder", at(100))
  drag.carry(at(150))
  passes(32)
  prefersReducedMotion(true)
  passes(16)
  expect(place("stock")).toEqual(at(250))
  expect(vi.getTimerCount()).toBe(0)
})

test("a second drag starts from where the first left all", () => {
  pick("holder", at(100))
  drag.carry(at(150))
  drag.drop()
  passes(SETTLED)
  pick("stock", at(250))
  drag.carry(at(250, 40))
  drag.drop()
  passes(SETTLED)
  pick("holder", at(150))
  drag.carry(at(100))
  drag.drop()
  passes(SETTLED)
  expect(place("holder")).toEqual(at(100))
  expect(place("stock")).toEqual(at(200, 40))
  expect(place("custodian")).toEqual(at(300, 40))
  expect(Object.fromEntries(drag.moved())).toEqual({
    holder: at(100),
    stock: at(200, 40),
    custodian: at(300, 40),
  })
})

test("a node picked up mid-sway or mid-glide is held, its fan sprung home from where it is", () => {
  base = new Map([...base, ["holder", at(40)], ["stock", at(80)]])
  pick("holder", at(40))
  drag.carry(at(140))
  expect(place("holder")).toEqual(at(140))
  expect(place("stock")).toEqual(at(80))
  // The glide goes on under it.
  base = new Map([...base, ["holder", at(70)], ["stock", at(150)]])
  expect(place("holder")).toEqual(at(140))
  passes(SETTLED)
  // As far from holder as in the layout.
  expect(place("stock")).toEqual(at(240))
})

test("what is cleared is in its own place, and a press on nothing takes nothing", () => {
  pick("holder", at(100))
  drag.carry(at(150))
  Effect.runSync(drag.clear)
  expect(drag.held()).toBeUndefined()
  expect(drag.over(base)).toBe(base)
  drag.carry(at(300))
  expect(drag.over(base)).toBe(base)
  drag.press(undefined, at(0))
  expect(drag.take()).toBe(false)
})
