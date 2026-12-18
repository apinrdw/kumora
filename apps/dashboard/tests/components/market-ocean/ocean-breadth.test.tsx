// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import { OceanBreadth } from "@/components/market-ocean/ocean-breadth"
import type { BreadthRow } from "@/lib/market-strip"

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
  previousClose: 1_000,
  change,
  changePercent: change / 10,
  value: 1e9,
  volume: 10_000,
  frequency: 100,
})

const BREADTH = {
  up: [row("BBCA", 50), row("TLKM", 10)],
  down: [row("BBRI", -20)],
  unchanged: [row("ASII", 0), row("ADRO", 0), row("GOTO", 0)],
}

const tabs = (container: HTMLElement) =>
  [...container.querySelectorAll("[role='tab']")].map((tab) => tab.textContent)

const codesShown = (container: HTMLElement) =>
  [...container.querySelectorAll("tbody tr")].map(
    (tr) => tr.querySelector("td")?.textContent
  )

test("offers Up, Down and Unchanged sub-tabs, each with its count, Up first", () => {
  const container = mount(
    <OceanBreadth
      breadth={BREADTH}
      selected={StockCode.make("BBCA")}
      onSelect={() => {}}
    />
  )
  expect(tabs(container)).toEqual(["Up 2", "Down 1", "Unchanged 3"])
  expect(codesShown(container)).toEqual(["BBCA", "TLKM"])
})

test("a sub-tab shows its group's codes", () => {
  const container = mount(
    <OceanBreadth
      breadth={BREADTH}
      selected={StockCode.make("BBCA")}
      onSelect={() => {}}
    />
  )
  const down = [...container.querySelectorAll("[role='tab']")].find((tab) =>
    tab.textContent?.startsWith("Down")
  )
  act(() => {
    down?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  expect(codesShown(container)).toEqual(["BBRI"])
})

test("follows the newest figures, a code moving from Up to Down", () => {
  const container = mount(
    <OceanBreadth
      breadth={BREADTH}
      selected={StockCode.make("BBCA")}
      onSelect={() => {}}
    />
  )
  act(() =>
    root?.render(
      <OceanBreadth
        breadth={{
          ...BREADTH,
          up: [row("TLKM", 10)],
          down: [row("BBCA", -5), row("BBRI", -20)],
        }}
        selected={StockCode.make("BBCA")}
        onSelect={() => {}}
      />
    )
  )
  expect(tabs(container)).toEqual(["Up 1", "Down 2", "Unchanged 3"])
  expect(codesShown(container)).toEqual(["TLKM"])
})

const pickTab = (container: HTMLElement, name: string) => {
  const tab = [...container.querySelectorAll("[role='tab']")].find((t) =>
    t.textContent?.startsWith(name)
  )
  act(() => {
    tab?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
}

const searchFor = (input: HTMLInputElement | undefined, text: string) =>
  act(() => {
    if (input === undefined) throw new Error("no code search")
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })

test("one code search narrows every sub-tab's list, and the counts stay the group's", () => {
  const container = mount(
    <OceanBreadth
      breadth={{
        up: [row("BBCA", 50), row("TLKM", 10)],
        down: [row("BBRI", -20), row("ASII", -10)],
        unchanged: [row("ADRO", 0)],
      }}
      selected={StockCode.make("BBCA")}
      onSelect={() => {}}
    />
  )
  const inputs = [...container.querySelectorAll("input")]
  expect(inputs.map((input) => input.labels?.[0]?.textContent)).toEqual([
    "Find a code",
  ])
  searchFor(inputs[0], "bb")
  expect(codesShown(container)).toEqual(["BBCA"])
  pickTab(container, "Down")
  expect(codesShown(container)).toEqual(["BBRI"])
  expect(tabs(container)).toEqual(["Up 2", "Down 2", "Unchanged 1"])
  searchFor(inputs[0], "")
  expect(codesShown(container)).toEqual(["BBRI", "ASII"])
})
