// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { describe, expect, test } from "vitest"

import { renderAt } from "../../support/render-at"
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
})
