// @vitest-environment happy-dom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { Toolbar } from "@/components/order-book-radar/toolbar"
import type { RadarSettings } from "@/lib/order-book-radar"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// What happy-dom lacks of a popup's browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true

const SETTINGS: RadarSettings = {
  floor: 1e9,
  codes: "all",
  search: "",
  heavySide: "any",
  rankBy: "imbalance",
  direction: "high",
}

const onChange = vi.fn<(patch: Partial<RadarSettings>) => void>()
let root: ReturnType<typeof createRoot>

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")))
  await act(async () =>
    root.render(<Toolbar settings={SETTINGS} onChange={onChange} note="" />)
  )
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  onChange.mockReset()
})

const select = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(
    (each) => each.labels[0]?.textContent === label
  )!

test("Codes is a radio group on the kept setting, and a pick changes it", async () => {
  const codes = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="radiogroup"][aria-label="Codes"] button[role="radio"]'
    ),
  ]
  expect(
    codes.map((each) => [each.textContent, each.getAttribute("aria-checked")])
  ).toEqual([
    ["All above floor", "true"],
    ["Watchlist", "false"],
  ])
  await act(async () => codes[1]!.click())
  expect(onChange.mock.calls).toEqual([[{ codes: "watchlist" }]])
})

test.each([
  ["Value floor", "Rp1 B", "Rp100 M", { floor: 100e6 }],
  ["Heavy side", "Any", "Small orders", { heavySide: "small" }],
  [
    "Rank by",
    "Imbalance",
    "Book age",
    { rankBy: "bookAge", direction: "high" },
  ],
])(
  "%s shows its setting, and a pick changes it",
  async (label, shown, option, patch) => {
    expect(select(label).textContent).toBe(shown)
    await act(async () => select(label).click())
    const picked = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ].find((each) => each.textContent === option)!
    await act(async () => picked.click())
    expect(onChange.mock.calls).toEqual([[patch]])
  }
)
