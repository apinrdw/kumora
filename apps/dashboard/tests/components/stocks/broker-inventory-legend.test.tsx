// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { act, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, test, vi } from "vitest"

import { mountAt, renderAt } from "../../support/render-at"
import { BrokerInventoryLegend } from "@/components/stocks/broker-inventory-legend"
import { BrokerPair, type LegendFigures } from "@/lib/broker-inventory"

const YP = {
  key: BrokerPair.make("YP.D"),
  broker: BrokerCode.make("YP"),
  investorType: "D" as const,
}

const parse = async (legend: LegendFigures, pinned = false) => {
  const host = document.createElement("div")
  host.innerHTML = await renderAt("/stocks/BBCA", () => (
    <BrokerInventoryLegend
      onFocus={() => undefined}
      code={StockCode.make("BBCA")}
      legend={legend}
      lines={[{ ...YP, color: "red", values: [] }]}
      measure="lots"
      pinned={pinned}
      onClear={() => undefined}
    />
  ))
  const section = host.querySelector('section[aria-label="Chart legend"]')
  if (section === null) throw new Error("no legend")
  return section
}

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// happy-dom lays nothing out. Here the table's box is `room` px wide, and
// the table 100 px a column; a resize observer is told when `resized` runs,
// as the browser tells it after the table grows or shrinks.
const layout = (room: number) => {
  const told = new Set<() => void>()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        told.add(this.callback)
      }
      disconnect() {
        told.delete(this.callback)
      }
    }
  )
  const columns = (element: HTMLElement) =>
    element.querySelectorAll("thead th").length * 100
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return columns(this)
    }
  )
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return columns(this) === 0 ? 0 : room
    }
  )
  return {
    resized: () =>
      act(() => {
        for (const callback of told) callback()
      }),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ROW = { ...YP, net: 150, avgBuy: 1_050, avgSell: 1_200, freq: 22 }
const RANGE: LegendFigures = {
  kind: "range",
  from: WibDate.make("2026-11-02"),
  to: WibDate.make("2026-11-06"),
  days: 5,
  change: undefined,
  rows: [ROW],
}
// A day: its table has a Day column more than the Range's.
const DAY: LegendFigures = {
  kind: "day",
  day: WibDate.make("2026-11-04"),
  candle: undefined,
  rows: [{ ...ROW, dayNet: -20 }],
}

// The legend mounted live, with `show` reading another form.
const mountLegend = async (legend: LegendFigures) => {
  let show: (next: { legend: LegendFigures; pinned: boolean }) => void = () =>
    undefined
  function Harness() {
    const [shown, setShown] = useState({ legend, pinned: false })
    useEffect(() => {
      show = setShown
    }, [])
    return (
      <BrokerInventoryLegend
        onFocus={() => undefined}
        code={StockCode.make("BBCA")}
        legend={shown.legend}
        lines={[{ ...YP, color: "red", values: [] }]}
        measure="lots"
        pinned={shown.pinned}
        onClear={() => undefined}
      />
    )
  }
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  await mountAt(root, "/stocks/BBCA", () => <Harness />)
  return {
    show: (next: { legend: LegendFigures; pinned: boolean }) =>
      act(() => show(next)),
    // Whether the table's box takes the pointer, to scroll.
    takesPointer: () => {
      const region = container.querySelector(
        '[role="region"][aria-label="Legend figures, scrollable"]'
      )
      return region !== null && region.className.includes("pointer-events-auto")
    },
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

const cells = (section: Element, selector: string) =>
  [...section.querySelectorAll(selector)].map((each) => each.textContent)

describe("BrokerInventoryLegend", () => {
  test("reads a pinned day: its open, high, low and close, and each line's running net, day net, averages and Freq", async () => {
    const section = await parse(
      {
        kind: "day",
        day: WibDate.make("2026-11-13"),
        candle: { open: 9_150, high: 9_400, low: 9_100, close: 9_350 },
        rows: [
          {
            ...YP,
            net: 6_000,
            dayNet: -100,
            avgBuy: 9_000,
            avgSell: undefined,
            freq: 24,
          },
        ],
      },
      true
    )
    expect(section.textContent).toContain("Pinned")
    expect(section.textContent).toContain("O 9,150 H 9,400 L 9,100 C 9,350")
    expect(
      section
        .querySelector('a[aria-label="Open Fri, Nov 13 in Market Live Waves"]')
        ?.getAttribute("href")
    ).toBe("/market-live?code=BBCA&day=2026-11-13")
    expect(cells(section, "thead th").slice(1)).toStrictEqual([
      "Net",
      "Day",
      "Avg buy",
      "Avg sell",
      "Freq",
    ])
    expect(cells(section, "tbody th")).toStrictEqual(["YP[D]"])
    expect(cells(section, "tbody td")).toStrictEqual([
      "+6,000",
      "−100",
      "9,000",
      "–",
      "24",
    ])
  })

  test("reads a selection: its dates, day count and price change, and a Clear", async () => {
    const section = await parse({
      kind: "selection",
      from: WibDate.make("2026-11-03"),
      to: WibDate.make("2026-11-06"),
      days: 4,
      change: 20,
      rows: [{ ...YP, net: 50, avgBuy: 1_100, avgSell: 1_200, freq: 12 }],
    })
    expect(section.textContent).toMatch(/^.*Selection.*Nov 3.*Nov 6.*4 days/)
    expect(section.textContent).toContain("20.00%")
    expect(cells(section, "button")).toContain("Clear")
    expect(cells(section, "thead th")).not.toContain("Day")
    expect(cells(section, "tbody td")).toStrictEqual([
      "+50",
      "1,100",
      "1,200",
      "12",
    ])
  })

  test("reads the Range with nothing to clear", async () => {
    const section = await parse({
      kind: "range",
      from: WibDate.make("2026-11-02"),
      to: WibDate.make("2026-11-06"),
      days: 5,
      change: undefined,
      rows: [{ ...YP, net: 150, avgBuy: 1_050, avgSell: 1_200, freq: 22 }],
    })
    expect(section.textContent).toMatch(/Range.*Nov 2.*Nov 6.*5 days/)
    expect(cells(section, "button")).not.toContain("Clear")
  })

  test("a hovered day never changes whether the table takes the pointer: the Range's fit decides it, and a pinned day's", async () => {
    // Room for the Range's 5 columns, not a day's 6.
    const { resized } = layout(550)
    const legend = await mountLegend(RANGE)
    expect(legend.takesPointer()).toBe(false)
    // The pointer over the plot reads a day whose table overflows: were
    // the table to take the pointer now, the hover under it would end, the
    // Range's table fit again, and the two take turns.
    legend.show({ legend: DAY, pinned: false })
    resized()
    expect(legend.takesPointer()).toBe(false)
    // Pinned, the day holds without the pointer: its table scrolls.
    legend.show({ legend: DAY, pinned: true })
    resized()
    expect(legend.takesPointer()).toBe(true)
    legend.show({ legend: RANGE, pinned: false })
    resized()
    expect(legend.takesPointer()).toBe(false)
    legend.unmount()
  })

  test("where the Range overflows, its table takes the pointer, and a hovered day keeps it", async () => {
    const { resized } = layout(450)
    const legend = await mountLegend(RANGE)
    expect(legend.takesPointer()).toBe(true)
    legend.show({ legend: DAY, pinned: false })
    resized()
    expect(legend.takesPointer()).toBe(true)
    legend.unmount()
  })
})
