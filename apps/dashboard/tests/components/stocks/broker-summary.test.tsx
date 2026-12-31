// @vitest-environment happy-dom
import { BrokerCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { BrokerSummary } from "@/components/stocks/broker-summary"
import type { Line, LineKey, SummaryRow } from "@/lib/broker-inventory"
import {
  BrokerPair,
  type Segment,
  type SummarySort,
} from "@/lib/inventory-view"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const row = (key: string, net: number): SummaryRow => ({
  key: BrokerPair.make(key),
  broker: BrokerCode.make(key.slice(0, 2)),
  investorType: key.endsWith("F") ? "F" : "D",
  buyLots: Math.max(net, 0),
  buyValue: Math.max(net, 0) * 100_000,
  avgBuy: net > 0 ? 1_000 : undefined,
  sellLots: Math.max(-net, 0),
  sellValue: Math.max(-net, 0) * 100_000,
  avgSell: net < 0 ? 1_000 : undefined,
  net,
  freq: 5,
})

// YP, PD, AK and CC trade; BK is plotted but didn't trade, so it has no
// row.
const ROWS = [
  row("YP.D", 300),
  row("PD.D", 200),
  row("CC.D", -50),
  row("AK.F", -100),
]
// Each one's broker inventory over the range's three days.
const INVENTORY = new Map<LineKey, ReadonlyArray<number>>([
  [BrokerPair.make("YP.D"), [100, 250, 300]],
  [BrokerPair.make("PD.D"), [0, 50, 200]],
  [BrokerPair.make("CC.D"), [-10, -20, -50]],
  [BrokerPair.make("AK.F"), [-100, -100, -100]],
  [BrokerPair.make("BK.F"), [0, 0, 0]],
])
const BK: Line & { color: string } = {
  key: BrokerPair.make("BK.F"),
  broker: BrokerCode.make("BK"),
  investorType: "F",
  color: "rgb(0, 0, 255)",
}
const AK = {
  key: BrokerPair.make("AK.F"),
  broker: BrokerCode.make("AK"),
  investorType: "F" as const,
  color: "rgb(255, 0, 0)",
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const mount = (
  hidden: ReadonlySet<LineKey> = new Set(),
  {
    rows = ROWS,
    marked,
    measure = "lots",
    running,
    selection,
    sort,
    segment = "all",
  }: {
    rows?: ReadonlyArray<SummaryRow>
    marked?: number
    measure?: "lots" | "value"
    running?: ReadonlyMap<LineKey, number>
    selection?: readonly [number, number]
    sort?: SummarySort
    segment?: Segment
  } = {}
) => {
  const calls = {
    onPlot: vi.fn<(line: Line) => void>(),
    onHide: vi.fn<(key: LineKey) => void>(),
    onRemove: vi.fn<(line: Line) => void>(),
    onFocus: vi.fn<(key: LineKey | undefined) => void>(),
    onSegment: vi.fn<(segment: Segment) => void>(),
  }
  act(() =>
    root.render(
      <BrokerSummary
        figures={{
          rows,
          range: ROWS,
          footer: {
            brokers: 4,
            lots: 650,
            trades: 0,
            missingTrades: 0,
            gapDays: 0,
          },
        }}
        inventory={{ values: INVENTORY, marked, selection }}
        measure={measure}
        running={running}
        plotted={{
          lines: [AK, BK],
          hidden,
          onHide: calls.onHide,
          onRemove: calls.onRemove,
        }}
        onPlot={calls.onPlot}
        onFocus={calls.onFocus}
        sort={sort}
        segment={segment}
        onSegment={calls.onSegment}
        onSort={() => undefined}
      />
    )
  )
  return calls
}

const bodyRows = () => [
  ...container.querySelectorAll<HTMLTableRowElement>("tbody tr"),
]
const rowOf = (broker: string) => {
  const found = bodyRows().find((each) =>
    each.querySelector("th")?.textContent?.startsWith(broker)
  )
  if (found === undefined) throw new Error(`no ${broker} row`)
  return found
}
const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find(
    (each) => each.getAttribute("aria-label") === name
  )
  if (found === undefined) throw new Error(`no ${name} button`)
  return found
}
const click = (element: Element) =>
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })

describe("BrokerSummary", () => {
  test("pins the plotted lines on top in plotted order, each in its colour, a line that didn't trade with dashes, and sorts the others below", () => {
    mount()
    expect(
      bodyRows().map((each) => each.querySelector("th")?.textContent)
    ).toStrictEqual(["AK[F]", "BK[F]", "YP[D]", "PD[D]", "CC[D]"])
    const swatch = (broker: string) =>
      rowOf(broker).querySelector<HTMLElement>("[data-swatch]")?.style
        .background
    expect([swatch("AK"), swatch("BK")]).toStrictEqual([
      "rgb(255, 0, 0)",
      "rgb(0, 0, 255)",
    ])
    expect(swatch("YP")).toBe("")
    expect(
      [...rowOf("BK").querySelectorAll("td")].map((cell) => cell.textContent)
    ).toStrictEqual(["", "–", "–", "–", "–", "–", "–"])
    expect(rowOf("AK").querySelector("td:nth-of-type(2)")?.textContent).toBe(
      "−100"
    )
  })

  test("the default order marks no header sorted; a sort picked marks its header, Net included", () => {
    const sorted = () =>
      [...container.querySelectorAll("thead th")].flatMap((cell) => {
        const dir = cell.getAttribute("aria-sort")
        return dir === null || dir === "none" ? [] : [[cell.textContent, dir]]
      })
    mount()
    expect(sorted()).toStrictEqual([])
    mount(new Set(), { sort: { column: "net", dir: "desc" } })
    expect(sorted()).toStrictEqual([["Net lots", "descending"]])
    mount(new Set(), { sort: { column: "freq", dir: "asc" } })
    expect(sorted()).toStrictEqual([["Freq", "ascending"]])
  })

  test("with a day marked, a Running net column shows each row's running net, a pinned line that didn't trade that day included; with none marked there is none", () => {
    const headers = () =>
      [...container.querySelectorAll("thead th")].map(
        (cell) => cell.textContent
      )
    mount()
    expect(headers()).not.toContain("Running net")
    mount(new Set(), {
      running: new Map<LineKey, number>([
        [BrokerPair.make("YP.D"), 1_250],
        [BrokerPair.make("BK.F"), -400],
        [BrokerPair.make("AK.F"), 0],
      ]),
    })
    expect(headers()).toStrictEqual([
      "Broker",
      "Inventory",
      "Net lots",
      "Running net",
      "Buy lots",
      "Avg buy",
      "Sell lots",
      "Avg sell",
      "Freq",
    ])
    const running = (broker: string) =>
      rowOf(broker).querySelector("td:nth-of-type(3)")?.textContent
    expect(running("YP")).toBe("+1,250")
    // BK didn't trade on the day: its figures are dashes, its running net not.
    expect(running("BK")).toBe("−400")
    expect(rowOf("BK").querySelector("td:nth-of-type(2)")?.textContent).toBe(
      "–"
    )
    expect(running("AK")).toBe("0")
    // PD has no running net given.
    expect(running("PD")).toBe("–")
  })

  test("Buy and Sell read in value under Net value", () => {
    mount(new Set(), { measure: "value" })
    expect(
      [...container.querySelectorAll("thead th")].map(
        (cell) => cell.textContent
      )
    ).toStrictEqual([
      "Broker",
      "Inventory",
      "Net value",
      "Buy value",
      "Avg buy",
      "Sell value",
      "Avg sell",
      "Freq",
    ])
    // YP bought 300 lots for Rp30 M.
    expect(rowOf("YP").querySelector("td:nth-of-type(3)")?.textContent).toBe(
      "Rp30 M"
    )
  })

  test("a click on an unplotted row plots it; a click on a pinned row doesn't", () => {
    const { onPlot } = mount()
    click(rowOf("PD").querySelector("td") as Element)
    expect(onPlot).toHaveBeenCalledWith(ROWS[1])
    onPlot.mockClear()
    click(rowOf("AK").querySelector("td") as Element)
    expect(onPlot).not.toHaveBeenCalled()
  })

  test("a pinned row hides or shows its line, and stops plotting it, without plotting anything", () => {
    const { onHide, onRemove, onPlot } = mount(new Set([BK.key]))
    click(button("Hide AK [F] line"))
    expect(onHide).toHaveBeenLastCalledWith("AK.F")
    click(button("Show BK [F] line"))
    expect(onHide).toHaveBeenLastCalledWith("BK.F")
    click(button("Stop plotting AK [F]"))
    expect(onRemove).toHaveBeenCalledWith(AK)
    expect(onPlot).not.toHaveBeenCalled()
    // A hidden line's row is faded; a shown one's isn't.
    expect(rowOf("BK").className).toContain("opacity")
    expect(rowOf("AK").className).not.toContain("opacity")
  })

  test("pointing at any row, pinned or not, focuses its broker, and leaving unfocuses", () => {
    const { onFocus } = mount()
    for (const [broker, key] of [
      ["BK", "BK.F"],
      ["PD", "PD.D"],
    ] as const) {
      // React reads enter and leave off pointerover and pointerout.
      act(() => {
        rowOf(broker).dispatchEvent(
          new PointerEvent("pointerover", { bubbles: true })
        )
      })
      expect(onFocus).toHaveBeenLastCalledWith(key)
      act(() => {
        rowOf(broker).dispatchEvent(
          new PointerEvent("pointerout", {
            bubbles: true,
            relatedTarget: document.body,
          })
        )
      })
      expect(onFocus).toHaveBeenLastCalledWith(undefined)
    }
  })

  test("Buyers, Sellers and All filter the unpinned rows by the net read, each with its count, the plotted rows pinned under each, and a click picks one", () => {
    const { onSegment } = mount()
    const segment = (name: RegExp) => {
      const found = [
        ...container.querySelectorAll<HTMLButtonElement>(
          '[role="group"][aria-label="Segment"] button'
        ),
      ].find((each) => name.test(each.textContent ?? ""))
      if (found === undefined) throw new Error(`no ${name} segment`)
      return found
    }
    expect(
      [
        ...container.querySelectorAll(
          '[role="group"][aria-label="Segment"] button'
        ),
      ].map((each) => each.textContent)
    ).toStrictEqual(["Buyers 2", "Sellers 2", "All 4"])
    const order = () =>
      bodyRows().map((each) => each.querySelector("th")?.textContent)
    expect(order()).toStrictEqual(["AK[F]", "BK[F]", "YP[D]", "PD[D]", "CC[D]"])
    click(segment(/^Sellers/))
    expect(onSegment).toHaveBeenLastCalledWith("sellers")
    mount(new Set(), { segment: "buyers" })
    expect(segment(/^Buyers/).getAttribute("aria-pressed")).toBe("true")
    expect(order()).toStrictEqual(["AK[F]", "BK[F]", "YP[D]", "PD[D]"])
    mount(new Set(), { segment: "sellers" })
    expect(order()).toStrictEqual(["AK[F]", "BK[F]", "CC[D]"])
  })

  test("over a day, a broker that didn't trade is in neither count and shows a dash under All", () => {
    mount(new Set(), { rows: [row("CC.D", 20), row("AK.F", -5)], marked: 1 })
    expect(
      [
        ...container.querySelectorAll(
          '[role="group"][aria-label="Segment"] button'
        ),
      ].map((each) => each.textContent)
    ).toStrictEqual(["Buyers 1", "Sellers 1", "All 4"])
    expect(
      bodyRows().map((each) => each.querySelector("th")?.textContent)
    ).toStrictEqual(["AK[F]", "BK[F]", "CC[D]", "YP[D]", "PD[D]"])
    expect(
      [...rowOf("YP").querySelectorAll("td")]
        .slice(1)
        .map((cell) => cell.textContent)
    ).toStrictEqual(["–", "–", "–", "–", "–", "–"])
    expect(rowOf("CC").textContent).toContain("+20")
  })

  test("each row's Inventory sparkline draws its course over the range and marks the marked day", () => {
    mount()
    const spark = (broker: string) =>
      rowOf(broker).querySelector("td:first-of-type svg")
    expect(spark("YP")?.querySelector("path")?.getAttribute("d")).toMatch(
      /^M0[.\d]*,[.\d]+L[.\d]+,[.\d]+L[.\d]+,[.\d]+$/
    )
    expect(spark("BK")).not.toBeNull()
    expect(spark("YP")?.querySelector("circle")).toBeNull()
    mount(new Set(), { marked: 1 })
    const mark = spark("YP")?.querySelector("circle")
    // The middle of three days sits halfway across.
    expect(Number(mark?.getAttribute("cx"))).toBeCloseTo(
      Number(spark("YP")?.getAttribute("viewBox")?.split(" ")[2]) / 2
    )
    const header = [...container.querySelectorAll("thead th")].map(
      (each) => each.textContent
    )
    expect(header.slice(0, 2)).toStrictEqual(["Broker", "Inventory"])
    // It shows in the compact dock too, Net after it, where Buy lots waits
    // for 600px.
    const heads = [...container.querySelectorAll("thead th")]
    expect(heads[1]?.classList.contains("hidden")).toBe(false)
    expect(heads[2]?.textContent).toBe("Net lots")
    expect(heads[2]?.classList.contains("hidden")).toBe(false)
    expect(heads[3]?.classList.contains("hidden")).toBe(true)
  })

  test("each row's Inventory sparkline shades the drag selection's days", () => {
    mount()
    const shade = (broker: string) =>
      rowOf(broker).querySelector("td:first-of-type svg rect")
    expect(shade("YP")).toBeNull()
    mount(new Set(), { selection: [1, 2] })
    // The last two of three days: from halfway across to the right edge,
    // on a pinned row and an unpinned one alike.
    for (const broker of ["YP", "BK"]) {
      const width = Number(
        rowOf(broker)
          .querySelector("td:first-of-type svg")
          ?.getAttribute("viewBox")
          ?.split(" ")[2]
      )
      expect(Number(shade(broker)?.getAttribute("x"))).toBeCloseTo(width / 2)
      expect(Number(shade(broker)?.getAttribute("width"))).toBeCloseTo(
        width / 2
      )
    }
  })
})
