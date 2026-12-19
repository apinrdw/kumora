// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { BrokerSummaryDock } from "@/components/stocks/broker-summary-dock"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const KEY = "kumora:stocks:broker-summary-width"

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  window.localStorage.clear()
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const mount = () =>
  act(() =>
    root.render(
      <BrokerSummaryDock
        plot={<div />}
        summary={<table aria-label="Broker summary" />}
      />
    )
  )

const grip = () => {
  const found = container.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize Broker summary"]'
  )
  if (found === null) throw new Error("no grip")
  return found
}
// The width the panel is given, in px, or none while it keeps its default.
const width = () => {
  const panel = grip().parentElement
  return panel?.style.getPropertyValue("--dock-width") || undefined
}
const pointer = (type: string, clientX: number) =>
  act(() => {
    grip().dispatchEvent(
      new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 })
    )
  })
const key = (name: string) =>
  act(() => {
    grip().dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: name })
    )
  })

describe("BrokerSummaryDock", () => {
  test("shows the summary with nothing to collapse it: no tab, no collapse button", () => {
    mount()
    expect(
      container.querySelector('table[aria-label="Broker summary"]')
    ).not.toBeNull()
    expect(container.querySelectorAll("button")).toHaveLength(0)
  })

  test("keeps its default width until the member resizes it", () => {
    mount()
    expect(width()).toBeUndefined()
    expect(grip().getAttribute("aria-valuemin")).toBe("380")
    expect(grip().getAttribute("aria-valuemax")).toBe("900")
  })

  test("a drag on its left edge widens or narrows it, between 380px and 900px, and this browser remembers the width", () => {
    window.localStorage.setItem(KEY, "500")
    mount()
    expect(width()).toBe("500px")
    // Leftward widens: the edge is the dock's left one.
    pointer("pointerdown", 1000)
    pointer("pointermove", 850)
    expect(width()).toBe("650px")
    pointer("pointerup", 850)
    expect(window.localStorage.getItem(KEY)).toBe("650")
    expect(grip().getAttribute("aria-valuenow")).toBe("650")
    pointer("pointerdown", 850)
    pointer("pointermove", 0)
    pointer("pointerup", 0)
    expect(width()).toBe("900px")
    pointer("pointerdown", 0)
    pointer("pointermove", 2000)
    pointer("pointerup", 2000)
    expect(width()).toBe("380px")
    // A drag the browser cancels keeps the width it reached.
    pointer("pointerdown", 1000)
    pointer("pointermove", 900)
    pointer("pointercancel", 900)
    expect(window.localStorage.getItem(KEY)).toBe("480")
    // A pointer that moves without pressing first resizes nothing.
    pointer("pointermove", 100)
    expect(width()).toBe("480px")
    // Mounted again, as after a reload, it opens at the width it was left.
    act(() => root.unmount())
    root = createRoot(container)
    mount()
    expect(width()).toBe("480px")
  })

  test("the arrow keys resize it from its edge too", () => {
    window.localStorage.setItem(KEY, "600")
    mount()
    key("ArrowLeft")
    expect(width()).toBe("616px")
    key("ArrowRight")
    key("ArrowRight")
    expect(width()).toBe("584px")
    expect(window.localStorage.getItem(KEY)).toBe("584")
  })

  test("a stored width out of bounds or unreadable is clamped or ignored", () => {
    window.localStorage.setItem(KEY, "2000")
    mount()
    expect(width()).toBe("900px")
    act(() => root.unmount())
    window.localStorage.setItem(KEY, "wide")
    root = createRoot(container)
    mount()
    expect(width()).toBeUndefined()
  })
})
