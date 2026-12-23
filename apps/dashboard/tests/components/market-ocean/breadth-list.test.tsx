// @vitest-environment happy-dom
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test, vi } from "vitest"

import { BreadthList } from "@/components/market-ocean/breadth-list"
import type { BreadthRow } from "@/lib/market-strip"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  vi.restoreAllMocks()
  window.localStorage.clear()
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

// A Breadth row of `code` at `changePercent` from a previous close of 1,000,
// that traded `value` Rp.
const row = (code: string, changePercent: number, value = 1e9): BreadthRow => {
  const change = changePercent * 10
  return {
    code: StockCode.make(code),
    last: 1_000 + change,
    change,
    changePercent,
    value,
    volume: value / ((1_000 + change) * 100),
    frequency: 100,
  }
}

// The codes in the table, top to bottom.
const codesShown = (container: HTMLElement) =>
  [...container.querySelectorAll("tbody tr")].map(
    (tr) => tr.querySelector("td")?.textContent
  )

const noSelect = () => {}

test("lists Up biggest gain first, ties by code A to Z", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2), row("ADRO", 5), row("TLKM", 5), row("ASII", 1)]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(container)).toEqual(["ADRO", "TLKM", "BBRI", "ASII"])
})

test("lists Down biggest loss first, ties by code A to Z", () => {
  const container = mount(
    <BreadthList
      group="down"
      rows={[
        row("BBRI", -2),
        row("TLKM", -5),
        row("ADRO", -5),
        row("ASII", -1),
      ]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(container)).toEqual(["ADRO", "TLKM", "BBRI", "ASII"])
})

test("lists Unchanged highest value first, ties by code A to Z", () => {
  const container = mount(
    <BreadthList
      group="unchanged"
      rows={[
        row("BBRI", 0, 2e9),
        row("TLKM", 0, 9e9),
        row("ASII", 0, 2e9),
        row("ADRO", 0, 1e8),
      ]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(container)).toEqual(["TLKM", "ASII", "BBRI", "ADRO"])
})

test("shows each row's code, last, change, change %, value, volume in lots, RVOL and frequency", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[
        {
          code: StockCode.make("BBCA"),
          last: 10_000,
          change: 500,
          changePercent: 5.26,
          value: 5e9,
          volume: 5_000,
          rvol: 1.26,
          frequency: 1_234,
        },
      ]}
      selected={StockCode.make("TLKM")}
      onSelect={noSelect}
    />
  )
  const headers = [...container.querySelectorAll("th")].map(
    (th) => th.textContent
  )
  expect(headers).toEqual([
    "Code",
    "Last",
    "Change",
    "Change %",
    "Value",
    "Volume (lot)",
    "RVOL",
    "Freq",
  ])
  const cells = [...container.querySelectorAll("tbody td")].map(
    (td) => td.textContent
  )
  expect(cells).toEqual([
    "BBCA",
    "10,000",
    // Only the % change carries a triangle; the rupiah change keeps its colour.
    "500",
    "▲ 5.26% naik",
    "Rp5 B",
    "5 K",
    "1.3x",
    "1,234",
  ])
})

test("shows RVOL amber from 2x, and a dash for a code with no baseline", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[
        { ...row("BBRI", 2), rvol: 2 },
        { ...row("ADRO", 3), rvol: 1.99 },
        row("ASII", 1),
      ]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  const rvolCells = [...container.querySelectorAll("tbody tr")].map((tr) => {
    const cell = tr.querySelectorAll("td")[6]?.firstElementChild
    return [cell?.textContent, cell?.classList.contains("text-warning")]
  })
  expect(rvolCells).toEqual([
    ["2.0x", false],
    ["2.0x", true],
    ["—", false],
  ])
})

test("a row click selects its code", () => {
  const onSelect = vi.fn<(code: string) => void>()
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2), row("ADRO", 5)]}
      selected={StockCode.make("BBCA")}
      onSelect={onSelect}
    />
  )
  const bbri = [...container.querySelectorAll("tbody tr")].find((tr) =>
    tr.textContent?.startsWith("BBRI")
  )
  act(() => {
    bbri?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  expect(onSelect).toHaveBeenCalledWith("BBRI")
})

test("marks the selected code's row", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2), row("ADRO", 5)]}
      selected={StockCode.make("BBRI")}
      onSelect={noSelect}
    />
  )
  const marked = [
    ...container.querySelectorAll("tbody tr[aria-selected='true']"),
  ].map((tr) => tr.querySelector("td")?.textContent)
  expect(marked).toEqual(["BBRI"])
})

test("says so when its group has no codes", () => {
  const container = mount(
    <BreadthList
      group="down"
      rows={[]}
      selected={StockCode.make("BBRI")}
      onSelect={noSelect}
    />
  )
  expect(container.textContent).toContain("No codes are down")
})

// The header's sort button named `name`.
const sortButton = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("th button")].find(
    (button) => button.textContent === name
  )

const click = (element: Element | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })

const ariaSorts = (container: HTMLElement) =>
  Object.fromEntries(
    [...container.querySelectorAll("th")].map((th) => [
      th.textContent,
      th.getAttribute("aria-sort"),
    ])
  )

const UP_ROWS = [row("BBRI", 2, 5e9), row("ADRO", 5, 1e9), row("TLKM", 1, 9e9)]

test("a header click sorts by its column, and a second click reverses it", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={UP_ROWS}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  click(sortButton(container, "Value"))
  expect(codesShown(container)).toEqual(["TLKM", "BBRI", "ADRO"])
  expect(ariaSorts(container)).toMatchObject({
    Value: "descending",
    "Change %": "none",
  })
  click(sortButton(container, "Value"))
  expect(codesShown(container)).toEqual(["ADRO", "BBRI", "TLKM"])
  expect(ariaSorts(container)).toMatchObject({ Value: "ascending" })
})

test("the picked sort survives a remount and applies to every group", () => {
  const up = mount(
    <BreadthList
      group="up"
      rows={UP_ROWS}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  click(sortButton(up, "Value"))
  act(() => root?.unmount())

  const down = mount(
    <BreadthList
      group="down"
      rows={[row("BBRI", -2, 5e9), row("ADRO", -5, 1e9), row("TLKM", -1, 9e9)]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(down)).toEqual(["TLKM", "BBRI", "ADRO"])
  expect(ariaSorts(down)).toMatchObject({ Value: "descending" })
})

test("with storage blocked each group keeps its default sort", () => {
  window.localStorage.setItem(
    "kumora:market-ocean:breadth-sort",
    JSON.stringify({ key: "value", dir: "desc" })
  )
  // Each read fails, as a blocked localStorage does.
  vi.spyOn(window, "localStorage", "get").mockReturnValue(
    undefined as unknown as Storage
  )
  const container = mount(
    <BreadthList
      group="up"
      rows={UP_ROWS}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(container)).toEqual(["ADRO", "BBRI", "TLKM"])
  expect(ariaSorts(container)).toMatchObject({ "Change %": "descending" })
})

test("a stored sort this list cannot read falls back to the defaults", () => {
  window.localStorage.setItem(
    "kumora:market-ocean:breadth-sort",
    JSON.stringify({ key: "name", dir: "up" })
  )
  const container = mount(
    <BreadthList
      group="up"
      rows={UP_ROWS}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  expect(codesShown(container)).toEqual(["ADRO", "BBRI", "TLKM"])
})

// Types `text` into the list's code search.
const search = (container: HTMLElement, text: string) => {
  const input = [...container.querySelectorAll("input")].find(
    (field) => field.labels?.[0]?.textContent === "Find a code"
  )
  if (input === undefined) throw new Error("no code search")
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

test("its code search narrows the rows by code, and clearing it shows every row", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2), row("ADRO", 5), row("BBCA", 1), row("TLKM", 3)]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  search(container, "bb")
  expect(codesShown(container)).toEqual(["BBRI", "BBCA"])
  search(container, " tlk ")
  expect(codesShown(container)).toEqual(["TLKM"])
  search(container, "dr")
  expect(codesShown(container)).toEqual(["ADRO"])
  search(container, "")
  expect(codesShown(container)).toEqual(["ADRO", "TLKM", "BBRI", "BBCA"])
})

test("a code search that matches nothing says so", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2)]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  search(container, "ZZZ")
  expect(container.querySelector("tbody")?.textContent).not.toContain("BBRI")
  expect(container.textContent).toContain("No up codes match ZZZ")
})

test("given a search, it shows no search of its own and lists the codes that match", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[row("BBRI", 2), row("ADRO", 5)]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
      search="adr"
    />
  )
  expect(container.querySelector("input")).toBeNull()
  expect(codesShown(container)).toEqual(["ADRO"])
})

test("sorting by RVOL puts codes with no baseline last either way", () => {
  const container = mount(
    <BreadthList
      group="up"
      rows={[
        row("ASII", 1),
        { ...row("BBRI", 2), rvol: 3.1 },
        { ...row("ADRO", 3), rvol: 0.4 },
      ]}
      selected={StockCode.make("BBCA")}
      onSelect={noSelect}
    />
  )
  click(sortButton(container, "RVOL"))
  const first = codesShown(container)
  click(sortButton(container, "RVOL"))
  expect([first, codesShown(container)]).toEqual([
    ["BBRI", "ADRO", "ASII"],
    ["ADRO", "BBRI", "ASII"],
  ])
})
