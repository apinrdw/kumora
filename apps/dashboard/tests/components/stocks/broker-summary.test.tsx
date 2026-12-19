// @vitest-environment happy-dom
import { BrokerCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { BrokerSummary } from "@/components/stocks/broker-summary"
import {
  BrokerPair,
  type Line,
  type LineKey,
  type SummaryRow,
} from "@/lib/broker-inventory"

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

// AK and YP trade; BK is plotted but didn't trade, so it has no row.
const ROWS = [row("YP.D", 300), row("PD.D", 200), row("AK.F", -100)]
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
    measure = "lots",
    running,
  }: {
    measure?: "lots" | "value"
    running?: ReadonlyMap<LineKey, number>
  } = {}
) => {
  const calls = {
    onPlot: vi.fn<(row: SummaryRow) => void>(),
    onHide: vi.fn<(key: LineKey) => void>(),
    onRemove: vi.fn<(line: Line) => void>(),
    onFocus: vi.fn<(key: LineKey | undefined) => void>(),
  }
  act(() =>
    root.render(
      <BrokerSummary
        rows={ROWS}
        footer={{
          brokers: 3,
          lots: 600,
          trades: 0,
          missingTrades: 0,
          gapDays: 0,
        }}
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
        sort={{ column: "net", dir: "desc" }}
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
    ).toStrictEqual(["AK[F]", "BK[F]", "YP[D]", "PD[D]"])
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
    ).toStrictEqual(["–", "–", "–", "–", "–", "–"])
    expect(rowOf("AK").querySelector("td:nth-of-type(5)")?.textContent).toBe(
      "−100"
    )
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
      "Buy lots",
      "Avg buy",
      "Sell lots",
      "Avg sell",
      "Net lots",
      "Running net",
      "Freq",
    ])
    const running = (broker: string) =>
      rowOf(broker).querySelector("td:nth-of-type(6)")?.textContent
    expect(running("YP")).toBe("+1,250")
    // BK didn't trade on the day: its figures are dashes, its running net not.
    expect(running("BK")).toBe("−400")
    expect(rowOf("BK").querySelector("td")?.textContent).toBe("–")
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
      "Buy value",
      "Avg buy",
      "Sell value",
      "Avg sell",
      "Net value",
      "Freq",
    ])
    // YP bought 300 lots for Rp30 M.
    expect(rowOf("YP").querySelector("td")?.textContent).toBe("Rp30 M")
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
})
