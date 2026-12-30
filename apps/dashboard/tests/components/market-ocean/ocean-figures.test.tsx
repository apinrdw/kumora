// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { OceanFigures } from "@/components/market-ocean/ocean-figures"
import type { BreadthRow, MarketStrip } from "@/lib/market-strip"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

const mount = (node: React.ReactNode) => {
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  act(() => root?.render(node))
  return container
}

// A Breadth row of `code` at `change` from a previous close of 1,000.
const row = (code: string, change: number): BreadthRow => ({
  code: StockCode.make(code),
  last: 1_000 + change,
  change,
  changePercent: change / 10,
  value: 1e9,
  volume: 10_000,
  frequency: 100,
})

const FIGURES: MarketStrip = {
  value: 5e12,
  frequency: 900_000,
  breadth: {
    up: [row("BBCA", 50), row("TLKM", 10)],
    down: [row("BBRI", -20)],
    unchanged: [row("ASII", 0), row("ADRO", 0), row("GOTO", 0)],
  },
}

const click = (element: Element | null | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })

// The header's buttons, by name.
const buttons = () =>
  [...document.querySelectorAll("button")].map((button) => button.textContent)

const countButton = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === name
  )

const dialog = () => document.querySelector("[role='dialog']")

const codesShown = () =>
  [...(dialog()?.querySelectorAll("tbody tr") ?? [])].map(
    (tr) => tr.querySelector("td")?.textContent
  )

const ocean = (onSelect = (_code: StockCode) => {}) => (
  <OceanFigures
    figures={FIGURES}
    selected={StockCode.make("GOTO")}
    onSelect={onSelect}
  />
)

// Before the day's figures are in.
const waiting = () => (
  <OceanFigures
    figures={undefined}
    selected={StockCode.make("GOTO")}
    onSelect={() => {}}
  />
)

test("each count is a button named for its group, with its count", () => {
  mount(ocean())
  expect(buttons()).toEqual(["Up 2", "Down 1", "Unchanged 3"])
})

test("a count opens a popover listing exactly its group's codes", () => {
  mount(ocean())
  expect(dialog()).toBeNull()
  click(countButton("Unchanged 3"))
  const title = dialog()?.getAttribute("aria-labelledby") ?? ""
  expect(document.getElementById(title)?.textContent).toBe("Unchanged codes")
  expect(codesShown()).toHaveLength(3)
  expect(new Set(codesShown())).toEqual(new Set(["ASII", "ADRO", "GOTO"]))
})

test("a row click selects its code and closes the popover", () => {
  const onSelect = vi.fn<(code: StockCode) => void>()
  mount(ocean(onSelect))
  click(countButton("Down 1"))
  click(dialog()?.querySelector("tbody tr"))
  expect(onSelect).toHaveBeenCalledWith("BBRI")
  expect(dialog()).toBeNull()
})

test("Escape closes the popover with focus back on its count", () => {
  mount(ocean())
  const up = countButton("Up 2")
  act(() => up?.focus())
  click(up)
  expect(dialog()).not.toBeNull()
  act(() => {
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  })
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(up)
})

test("the popover keeps its list as the figures refresh", () => {
  mount(ocean())
  click(countButton("Up 2"))
  act(() =>
    root?.render(
      <OceanFigures
        figures={{
          ...FIGURES,
          breadth: {
            ...FIGURES.breadth,
            up: [...FIGURES.breadth.up, row("ASII", 5)],
          },
        }}
        selected={StockCode.make("GOTO")}
        onSelect={() => {}}
      />
    )
  )
  expect(codesShown()).toHaveLength(3)
})

test("each figure is a dash until the day's figures are in, never a zero", () => {
  const container = mount(waiting())
  const figure = (name: string) =>
    container.querySelector(`[aria-label="${name}"]`)?.textContent
  expect(figure("Value")).toBe("Value —")
  expect(figure("Freq")).toBe("Freq —")
  expect(buttons()).toEqual(["Up —", "Down —", "Unchanged —"])
})

test("a list opened before the day's figures are in is loading, and fills as they come", () => {
  mount(waiting())
  click(countButton("Up —"))
  expect(dialog()?.querySelector('[role="status"]')).not.toBeNull()
  expect(dialog()?.textContent).not.toContain("No codes are up")
  act(() => root?.render(ocean()))
  expect(codesShown()).toEqual(["BBCA", "TLKM"])
})
