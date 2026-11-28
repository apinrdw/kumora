// @vitest-environment happy-dom
import { mount } from "@ui-sdk/core/testing"
import { afterEach, expect, test, vi } from "vitest"

import { mapCanvas } from "@/components/holder-map/map-canvas"

// The frame's place on the page, so a pointer's page point isn't its point
// in the frame.
const FRAME = { left: 10, top: 20, width: 400, height: 200 }
// Fits at zoom 2, its origin at the frame's centre.
const EXTENT = { left: -100, top: -50, right: 100, bottom: 50 }
const FITTED = { x: 200, y: 100, zoom: 2 }

let unmount: (() => void) | undefined
afterEach(() => unmount?.())

// The frame with a node in it, fitted, as the map draws it: `reached` hears
// the clicks that reach the node.
const mountMap = (extent: typeof EXTENT | undefined = EXTENT) => {
  const view = mount(mapCanvas, { extent }, "<root></root>")
  unmount = view.unmount
  const { root } = view
  root.getBoundingClientRect = () =>
    new DOMRect(FRAME.left, FRAME.top, FRAME.width, FRAME.height)
  const capture = vi.fn<(pointer: number) => void>()
  root.setPointerCapture = capture
  root.hasPointerCapture = () => capture.mock.calls.length > 0
  root.releasePointerCapture = () => {}
  const node = document.createElement("span")
  root.append(node)
  const reached = vi.fn<() => void>()
  node.addEventListener("click", reached)
  view.api.fit()
  // A pointer event on the node, at (x, y) in the frame.
  const pointer = (
    type: string,
    [x, y]: readonly [number, number],
    init: PointerEventInit = {}
  ) =>
    node.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
        clientX: FRAME.left + x,
        clientY: FRAME.top + y,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    )
  const drag = (
    from: readonly [number, number],
    to: readonly [number, number]
  ) => {
    pointer("pointerdown", from)
    pointer("pointermove", to)
    pointer("pointerup", to)
  }
  const click = () => {
    reached.mockClear()
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    return reached.mock.calls.length
  }
  const wheel = (init: { deltaY: number; ctrlKey?: boolean }) => {
    // happy-dom's WheelEvent leaves out its pointer and its modifiers.
    const event = Object.assign(
      new MouseEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: FRAME.left + 100,
        clientY: FRAME.top + 50,
        ctrlKey: init.ctrlKey ?? false,
      }),
      { deltaX: 0, deltaY: init.deltaY, deltaMode: 0 }
    )
    node.dispatchEvent(event)
    return event
  }
  const key = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
      ...init,
    })
    node.dispatchEvent(event)
    return event
  }
  const viewport = () => view.state.viewport
  return { ...view, capture, pointer, drag, click, wheel, key, viewport }
}

// The canvas point drawn at (x, y) in the frame.
const under = (
  { x, y, zoom }: typeof FITTED,
  [atX, atY]: readonly [number, number]
) => [(atX - x) / zoom, (atY - y) / zoom]

test("a fit shows the whole extent, with no padding and past 1x", () => {
  expect(mountMap().viewport()).toEqual(FITTED)
})

test("a fit fills the tighter side and centres the other", () => {
  const map = mountMap({ left: -100, top: -10, right: 300, bottom: 10 })
  expect(map.viewport()).toEqual({ x: 100, y: 100, zoom: 1 })
})

test("a fit zooms out past 0.1x to show a hub", () => {
  const map = mountMap({ left: 0, top: 0, right: 40_000, bottom: 100 })
  expect(map.viewport().zoom).toBe(0.01)
})

test("zooms in to 100x and out to 0.001x, and no further", () => {
  const map = mountMap()
  map.api.viewport.zoomBy(1e9)
  expect(map.viewport().zoom).toBe(100)
  map.api.viewport.zoomBy(1e-9)
  expect(map.viewport().zoom).toBe(0.001)
})

test("a plain wheel zooms round the pointer, and the page doesn't scroll", () => {
  const map = mountMap()
  const before = under(map.viewport(), [100, 50])
  const event = map.wheel({ deltaY: -200 })
  expect(event.defaultPrevented).toBe(true)
  expect(map.viewport().zoom).toBeCloseTo(2 * Math.exp(0.3))
  const after = under(map.viewport(), [100, 50])
  expect(after[0]).toBeCloseTo(before[0] ?? NaN)
  expect(after[1]).toBeCloseTo(before[1] ?? NaN)
  map.wheel({ deltaY: 200 })
  expect(map.viewport().zoom).toBeCloseTo(2)
})

test("wheel notches before a render add up", () => {
  const map = mountMap()
  map.wheel({ deltaY: -100 })
  map.wheel({ deltaY: -100 })
  expect(map.viewport().zoom).toBeCloseTo(2 * Math.exp(0.3))
})

test("a trackpad pinch, a wheel with Ctrl, zooms round the pointer", () => {
  const map = mountMap()
  const before = under(map.viewport(), [100, 50])
  const event = map.wheel({ deltaY: -10, ctrlKey: true })
  expect(event.defaultPrevented).toBe(true)
  expect(map.viewport().zoom).toBeGreaterThan(2)
  expect(under(map.viewport(), [100, 50])[0]).toBeCloseTo(before[0] ?? NaN)
})

test("a drag that starts on a node pans the map with the pointer, its first move counted", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [160, 90])
  expect(map.viewport()).toEqual({ x: 260, y: 90, zoom: 2 })
  map.pointer("pointermove", [170, 90])
  expect(map.viewport()).toEqual({ x: 270, y: 90, zoom: 2 })
})

test("a press within the click slop pans nothing, captures nothing and clicks its node", () => {
  const map = mountMap()
  map.drag([100, 100], [102, 102])
  expect(map.viewport()).toEqual(FITTED)
  expect(map.capture).not.toHaveBeenCalled()
  expect(map.click()).toBe(1)
})

test("the click that ends a drag never reaches the node, and only that one", () => {
  const map = mountMap()
  map.drag([100, 100], [200, 100])
  expect(map.click()).toBe(0)
  map.drag([200, 100], [200, 100])
  expect(map.click()).toBe(1)
})

test("a click reaches the node after a drag the browser cancelled", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [200, 100])
  map.pointer("pointercancel", [200, 100])
  const at = map.viewport()
  map.pointer("pointermove", [300, 100])
  expect(map.viewport()).toEqual(at)
  expect(map.click()).toBe(1)
})

test("a press after a drag whose click never came is a click on the node", () => {
  const map = mountMap()
  map.drag([100, 100], [200, 100])
  map.drag([150, 100], [150, 100])
  expect(map.click()).toBe(1)
})

test("a press released outside the frame before it became a drag pans nothing when the pointer comes back", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [102, 100])
  map.root.dispatchEvent(
    new PointerEvent("pointerleave", { pointerId: 1, buttons: 1 })
  )
  map.pointer("pointermove", [200, 100])
  expect(map.viewport()).toEqual(FITTED)
})

test("a move with no button held ends the press or drag it finds", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [200, 100], { buttons: 0 })
  map.pointer("pointermove", [210, 100])
  expect(map.viewport()).toEqual(FITTED)
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [150, 100])
  const dragged = map.viewport()
  expect(dragged).toEqual({ ...FITTED, x: 250 })
  map.pointer("pointermove", [200, 100], { buttons: 0 })
  map.pointer("pointermove", [210, 100])
  expect(map.viewport()).toEqual(dragged)
})

test("a press whose drag never ended starts afresh, not a pinch with it", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100], { pointerId: 1 })
  map.pointer("pointermove", [150, 100], { pointerId: 1 })
  map.pointer("pointerdown", [100, 100], { pointerId: 2 })
  map.pointer("pointermove", [150, 100], { pointerId: 2 })
  expect(map.viewport()).toEqual({ ...FITTED, x: 300 })
})

test("another button's press pans nothing", () => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100], { button: 2, buttons: 2 })
  // The primary button pressed too, as a chord.
  map.pointer("pointermove", [200, 100], { buttons: 3 })
  map.pointer("pointerup", [200, 100])
  expect(map.viewport()).toEqual(FITTED)
  expect(map.click()).toBe(1)
})

const first = { pointerId: 1, pointerType: "touch", isPrimary: true }
const second = { pointerId: 2, pointerType: "touch", isPrimary: false }

test("a pinch zooms as far as its fingers spread, and ends in no click", () => {
  const map = mountMap()
  map.pointer("pointerdown", [150, 100], first)
  map.pointer("pointerdown", [250, 100], second)
  map.pointer("pointermove", [300, 100], second)
  map.pointer("pointermove", [100, 100], first)
  // 100 px apart, now 200.
  expect(map.viewport().zoom).toBeCloseTo(4)
  map.pointer("pointerup", [300, 100], second)
  map.pointer("pointerup", [100, 100], first)
  expect(map.click()).toBe(0)
})

test("a finger left on the map after a pinch pans it", () => {
  const map = mountMap()
  map.pointer("pointerdown", [150, 100], first)
  map.pointer("pointerdown", [250, 100], second)
  map.pointer("pointerup", [250, 100], second)
  map.pointer("pointermove", [180, 100], first)
  expect(map.viewport()).toEqual({ ...FITTED, x: 230 })
  map.pointer("pointerup", [180, 100], first)
  expect(map.click()).toBe(0)
})

test("a drag already panning becomes a pinch when a second finger lands", () => {
  const map = mountMap()
  map.pointer("pointerdown", [140, 100], first)
  map.pointer("pointermove", [150, 100], first)
  map.pointer("pointerdown", [250, 100], second)
  map.pointer("pointermove", [350, 100], second)
  expect(map.viewport().zoom).toBeCloseTo(4)
})

test("+ and - zoom round the centre, and 0 fits", () => {
  const map = mountMap()
  const centre = under(map.viewport(), [200, 100])
  expect(map.key("+").defaultPrevented).toBe(true)
  const { zoom } = map.viewport()
  expect(zoom).toBeGreaterThan(2)
  expect(under(map.viewport(), [200, 100])).toEqual(centre)
  map.key("-")
  expect(map.viewport().zoom).toBeLessThan(zoom)
  map.key("+")
  map.api.viewport.panBy(50, 0)
  expect(map.key("0").defaultPrevented).toBe(true)
  expect(map.viewport()).toEqual(FITTED)
})

test("the arrow keys and the browser's own zoom keys are left alone", () => {
  const map = mountMap()
  for (const [name, init] of [
    ["ArrowRight", {}],
    ["Enter", {}],
    ["0", { ctrlKey: true }],
    ["0", { metaKey: true }],
    ["+", { ctrlKey: true }],
  ] as const)
    expect(map.key(name, init).defaultPrevented).toBe(false)
  expect(map.viewport()).toEqual(FITTED)
})

test("a map still laying out takes no gesture, and lets the page scroll", () => {
  const view = mount(mapCanvas, {}, "<root></root>")
  unmount = view.unmount
  const before = view.state.viewport
  const event = new WheelEvent("wheel", { deltaY: 100, cancelable: true })
  view.root.dispatchEvent(event)
  view.api.fit()
  expect(event.defaultPrevented).toBe(false)
  expect(view.state.viewport).toEqual(before)
})
