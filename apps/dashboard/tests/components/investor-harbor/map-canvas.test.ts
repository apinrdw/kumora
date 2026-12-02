// @vitest-environment happy-dom
import { mount } from "@ui-sdk/core/testing"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { mapCanvas } from "@/components/investor-harbor/map-canvas"

import {
  holdFrames,
  passes,
  prefersReducedMotion,
  releaseFrames,
  SETTLED,
} from "./motion"

// The frame's place on the page, so a pointer's page point isn't its point
// in the frame.
const FRAME = { left: 10, top: 20, width: 400, height: 200 }
// Fits at zoom 2, its origin at the frame's centre.
const EXTENT = { left: -100, top: -50, right: 100, bottom: 50 }
const FITTED = { x: 200, y: 100, zoom: 2 }

let unmount: (() => void) | undefined
// Every ease at its end: the gestures below are of a map at rest.
beforeEach(() => {
  prefersReducedMotion(true)
})
afterEach(() => {
  unmount?.()
  releaseFrames()
})

// The frame with a node in it, fitted, as the map draws it: `reached` hears
// the clicks that reach the node.
test("fits below what lies over its top", () => {
  const { width, height } = FRAME
  const view = mount(
    mapCanvas,
    {
      extent: EXTENT,
      size: { width, height },
      over: { top: 50, corner: { width: 0, height: 0 } },
    },
    "<root><world></world></root>"
  )
  unmount = view.unmount
  view.api.fit()
  expect(view.state.viewport).toEqual({ x: 200, y: 125, zoom: 1.5 })
})

const mountMap = (extent: typeof EXTENT | undefined = EXTENT) => {
  const { width, height } = FRAME
  const view = mount(
    mapCanvas,
    { extent, size: { width, height } },
    "<root><world></world></root>"
  )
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
  view.api.draw({
    scene: { rings: [], nodes: [], links: [] },
    layout: { orbits: [], positions: {}, rings: [] },
    searched: undefined,
  })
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

test.for([
  { deltaY: -200, ctrlKey: false },
  { deltaY: -10, ctrlKey: true },
])("a drag goes on at the zoom a wheel of %o gave it", (wheel) => {
  const map = mountMap()
  map.pointer("pointerdown", [100, 100])
  map.pointer("pointermove", [150, 100])
  map.wheel(wheel)
  const zoomed = map.viewport()
  expect(zoomed.zoom).toBeGreaterThan(FITTED.zoom)
  map.pointer("pointermove", [160, 110])
  expect(map.viewport()).toEqual({
    x: expect.closeTo(zoomed.x + 10),
    y: expect.closeTo(zoomed.y + 10),
    zoom: zoomed.zoom,
  })
  map.pointer("pointerup", [160, 110])
  expect(map.click()).toBe(0)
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

describe("an ease", () => {
  beforeEach(() => {
    holdFrames()
  })

  // Zoomed off its fit by a wheel, which is direct.
  const zoomed = () => {
    const map = mountMap()
    map.wheel({ deltaY: -400 })
    return { map, from: map.viewport() }
  }
  // Part of the way through the ease of a key's zoom.
  const easing = () => {
    const map = mountMap()
    map.key("+")
    passes(100)
    const shown = map.viewport()
    expect(shown.zoom).toBeGreaterThan(FITTED.zoom)
    return { map, shown }
  }
  // Where a wheel zooms, in the frame.
  const POINTER = [100, 50] as const

  test("fits from the viewport shown, frame by frame", () => {
    const { map, from } = zoomed()
    map.key("0")
    expect(map.viewport()).toEqual(from)
    let before = from.zoom
    for (let frame = 0; frame < 8; frame++) {
      passes(32)
      const { zoom } = map.viewport()
      expect(zoom).toBeLessThan(before)
      expect(zoom).toBeGreaterThan(FITTED.zoom)
      before = zoom
    }
    passes(SETTLED)
    expect(map.viewport()).toEqual(FITTED)
  })

  test("a button zooms round the centre throughout", () => {
    const map = mountMap()
    const centre = under(map.viewport(), [200, 100])
    map.api.goal.zoomBy(1.5)
    for (let frame = 0; frame < 30; frame++) {
      passes(16)
      const [x, y] = under(map.viewport(), [200, 100])
      expect(x).toBeCloseTo(centre[0] ?? NaN)
      expect(y).toBeCloseTo(centre[1] ?? NaN)
    }
    expect(map.viewport().zoom).toBeCloseTo(3)
  })

  test("takes no wheel, drag or pinch: each moves the map at once", () => {
    const map = mountMap()
    map.wheel({ deltaY: -100 })
    map.drag([100, 100], [160, 90])
    map.pointer("pointerdown", [150, 100], first)
    map.pointer("pointerdown", [250, 100], second)
    map.pointer("pointermove", [350, 100], second)
    const at = map.viewport()
    expect(at.zoom).toBeCloseTo(4 * Math.exp(0.15))
    passes(SETTLED)
    expect(map.viewport()).toEqual(at)
  })

  test("adds a zoom up on the one still easing", () => {
    const map = mountMap()
    map.api.goal.zoomBy(1.5)
    passes(50)
    map.api.goal.zoomBy(1.5)
    passes(SETTLED)
    expect(map.viewport().zoom).toBeCloseTo(2 * 1.5 * 1.5)
  })

  test("a zoom key announces the zoom it goes to", () => {
    const map = mountMap()
    map.key("+")
    expect(map.announced.at(-1)).toBe("Zoom 250%")
  })

  test("goes on from the viewport shown when another starts", () => {
    const { map, shown } = easing()
    map.key("0")
    expect(map.viewport()).toEqual(shown)
    passes(16)
    expect(map.viewport().zoom).toBeLessThan(shown.zoom)
    expect(map.viewport().zoom).toBeGreaterThan(FITTED.zoom)
    passes(SETTLED)
    expect(map.viewport()).toEqual(FITTED)
  })

  test("still moves when one starts each frame, as a resize does", () => {
    const map = mountMap()
    for (let frame = 0; frame < 20; frame++) {
      map.api.goal.panBy(10, 0)
      passes(16)
    }
    expect(map.viewport().x).toBeGreaterThan(FITTED.x + 100)
  })

  test("a wheel interrupts it, zooming from the viewport shown", () => {
    const { map, shown } = easing()
    map.wheel({ deltaY: -100 })
    const at = map.viewport()
    expect(at.zoom).toBeCloseTo(shown.zoom * Math.exp(0.15))
    const before = under(shown, POINTER)
    expect(under(at, POINTER)[0]).toBeCloseTo(before[0] ?? NaN)
    passes(SETTLED)
    expect(map.viewport()).toEqual(at)
    // A zoom after it starts from there too, not from where it was going.
    map.api.goal.zoomBy(2)
    passes(SETTLED)
    expect(map.viewport().zoom).toBeCloseTo(at.zoom * 2)
  })

  test("a wheel that can zoom no further interrupts it too", () => {
    const map = mountMap()
    map.api.viewport.zoomBy(1e9)
    map.api.goal.panBy(100, 0)
    passes(100)
    const shown = map.viewport()
    map.wheel({ deltaY: -100 })
    passes(SETTLED)
    expect(map.viewport()).toEqual(shown)
  })

  test("a drag interrupts it, panning from the viewport shown", () => {
    const { map, shown } = easing()
    map.pointer("pointerdown", [100, 100])
    map.pointer("pointermove", [160, 90])
    const at = { ...shown, x: shown.x + 60, y: shown.y - 10 }
    expect(map.viewport()).toEqual(at)
    passes(SETTLED)
    expect(map.viewport()).toEqual(at)
  })

  test("a press within the click slop lets it finish", () => {
    const { map, shown } = easing()
    map.drag([100, 100], [102, 102])
    passes(SETTLED)
    expect(map.viewport().zoom).toBeGreaterThan(shown.zoom)
  })

  test("a pinch interrupts it as its second finger lands", () => {
    const { map, shown } = easing()
    map.pointer("pointerdown", [150, 100], first)
    map.pointer("pointerdown", [250, 100], second)
    passes(SETTLED)
    expect(map.viewport()).toEqual(shown)
    map.pointer("pointermove", [350, 100], second)
    expect(map.viewport().zoom).toBeCloseTo(shown.zoom * 2)
  })

  test.for([100, SETTLED])(
    "a drag holding through one for %i ms goes on from where it had come",
    (ms) => {
      const map = mountMap()
      map.pointer("pointerdown", [100, 100])
      map.pointer("pointermove", [150, 100])
      map.key("+")
      passes(ms)
      const shown = map.viewport()
      expect(shown.zoom).toBeGreaterThan(FITTED.zoom)
      map.pointer("pointermove", [160, 110])
      const at = { ...shown, x: shown.x + 10, y: shown.y + 10 }
      expect(map.viewport()).toEqual(at)
      map.pointer("pointermove", [170, 110])
      expect(map.viewport()).toEqual({ ...at, x: at.x + 10 })
      map.pointer("pointerup", [170, 110])
      expect(map.click()).toBe(0)
      passes(SETTLED)
      expect(map.viewport()).toEqual({ ...at, x: at.x + 10 })
    }
  )

  test("a pinch holding through one goes on from where it had come", () => {
    const map = mountMap()
    map.pointer("pointerdown", [150, 100], first)
    map.pointer("pointerdown", [250, 100], second)
    map.pointer("pointermove", [350, 100], second)
    map.key("0")
    passes(100)
    const shown = map.viewport()
    // 200 px apart, now 300.
    map.pointer("pointermove", [450, 100], second)
    expect(map.viewport().zoom).toBeCloseTo(shown.zoom * 1.5)
    map.pointer("pointerup", [450, 100], second)
    map.pointer("pointerup", [150, 100], first)
    expect(map.click()).toBe(0)
  })

  test("jumps to its end under reduced motion, even part of the way", () => {
    const { map, from } = zoomed()
    prefersReducedMotion(true)
    map.key("0")
    expect(map.viewport()).toEqual(FITTED)
    prefersReducedMotion(false)
    map.wheel({ deltaY: -400 })
    map.key("0")
    passes(50)
    expect(map.viewport().zoom).toBeLessThan(from.zoom)
    prefersReducedMotion(true)
    passes(16)
    expect(map.viewport()).toEqual(FITTED)
  })

  test("stops with its map", () => {
    const { map } = easing()
    expect(vi.getTimerCount()).toBe(1)
    map.unmount()
    unmount = undefined
    expect(vi.getTimerCount()).toBe(0)
  })
})
