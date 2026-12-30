// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { describe, expect, test, vi } from "vitest"

import { renderAt } from "../../support/render-at"
import { BrokerInventoryChart } from "@/components/stocks/broker-inventory-chart"
import type { DaySpan } from "@/lib/broker-inventory"
import { BrokerPair, type Scale } from "@/lib/inventory-view"
import type {
  BrokerInventoryRead,
  CandleColumns,
} from "@/server/broker-totals/inventory"

// The server render must never load Lightweight Charts (ADR 0025).
vi.mock("lightweight-charts", () => {
  throw new Error("the server render imported Lightweight Charts")
})

const DAYS = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"].map(
  (day) => WibDate.make(day)
)
// Nov 12 is a gap: never built, so the read has no candle for it.
const BUILT = [true, true, false, true]
const CANDLES: CandleColumns = {
  day: [0, 1, 3],
  open: [9_000, 9_100, 9_150],
  high: [9_150, 9_200, 9_400],
  low: [8_950, 9_050, 9_100],
  close: [9_100, 9_050, 9_350],
  volume: [1_000, 400, 2_500],
  value: [0, 0, 0],
  trades: [0, 0, 0],
}

interface Handlers {
  readonly onHover?: (day: number | undefined) => void
  readonly onPin?: (day: number) => void
  readonly onSelect?: (span: DaySpan) => void
  readonly scale?: Scale
  readonly exDates?: BrokerInventoryRead["exDates"]
}

const chart = (
  marked?: number,
  selection?: DaySpan,
  days = DAYS,
  built = BUILT,
  candles = CANDLES,
  handlers: Handlers = {}
) => (
  <BrokerInventoryChart
    avgLines={[]}
    exDates={handlers.exDates ?? []}
    onFocus={() => undefined}
    marked={marked}
    pinned={false}
    selection={selection}
    netAxis={{ measure: "lots", scale: handlers.scale ?? "own" }}
    onHover={handlers.onHover ?? (() => undefined)}
    onPin={handlers.onPin ?? (() => undefined)}
    onSelect={handlers.onSelect ?? (() => undefined)}
    focus={undefined}
    code={StockCode.make("BBCA")}
    days={days}
    range={[WibDate.make("2026-11-10"), WibDate.make("2026-11-13")]}
    built={built}
    candles={candles}
    lines={[
      {
        key: BrokerPair.make("YP.D"),
        broker: BrokerCode.make("YP"),
        investorType: "D",
        color: "red",
        values: days.map((_, day) => 100 * (day + 1)),
      },
    ]}
  />
)

const render = (marked?: number, selection?: DaySpan) =>
  renderAt("/stocks/BBCA", () => chart(marked, selection))

// The static HTML, parsed, to read the drawing's geometry.
const parse = async (marked?: number, selection?: DaySpan) => {
  const host = document.createElement("div")
  host.innerHTML = await render(marked, selection)
  return host
}

describe("BrokerInventoryChart", () => {
  test("renders its frame and text copy on the server, without Lightweight Charts", async () => {
    const host = await parse()
    const frame = host.querySelector('[role="img"]')
    expect(frame?.getAttribute("aria-label")).toBe("Broker inventory chart")
    expect(frame?.children).toHaveLength(0)
    expect(textCopy(host)).not.toBeNull()
  })

  test("links each built day's candle to that recorded day in Market Ocean, with its prices", async () => {
    const copy = textCopy(await parse())
    const candles = copy.querySelector('ul[aria-label="Candles"]')
    const links = [...(candles?.querySelectorAll("a") ?? [])]
    expect(
      links.map((link) => [
        link.getAttribute("aria-label"),
        link.getAttribute("href"),
      ])
    ).toStrictEqual([
      ["Open Nov 10 in Market Ocean", "/market-ocean?code=BBCA&day=2026-11-10"],
      ["Open Nov 11 in Market Ocean", "/market-ocean?code=BBCA&day=2026-11-11"],
      ["Open Nov 13 in Market Ocean", "/market-ocean?code=BBCA&day=2026-11-13"],
    ])
    expect(candles?.lastElementChild?.textContent).toBe(
      "Nov 13 O 9,150 H 9,400 L 9,100 C 9,350"
    )
  })
})

const textCopy = (host: ParentNode) => {
  const copy = host.querySelector(
    '[role="group"][aria-label="Broker inventory chart as text"]'
  )
  if (copy === null) throw new Error("no text copy")
  return copy
}

const texts = (copy: Element, selector: string) =>
  [...copy.querySelectorAll(selector)].map((each) => each.textContent)

describe("BrokerInventoryChart's text copy", () => {
  test("lists each plotted line by its broker code, investor type and last value", async () => {
    const copy = textCopy(await parse())
    expect(
      copy.querySelector('ul[aria-label="Plotted lines"]')?.textContent
    ).toBe("YP [D] +400")
  })

  test("names the Scale: Own range, or Shared", async () => {
    const scaleOf = async (scale: Scale) => {
      const host = document.createElement("div")
      host.innerHTML = await renderAt("/stocks/BBCA", () =>
        chart(undefined, undefined, DAYS, BUILT, CANDLES, { scale })
      )
      return [...textCopy(host).querySelectorAll("p")]
        .map(({ textContent }) => textContent)
        .find((text) => text.startsWith("Scale:"))
    }
    expect(await scaleOf("own")).toBe(
      "Scale: Own range, each line from its own low to its high"
    )
    expect(await scaleOf("shared")).toBe(
      "Scale: Shared, every line on the net axis"
    )
  })

  test("names the gap days, each a dated time", async () => {
    const copy = textCopy(await parse())
    expect(texts(copy, "p")).toContain("Gap days: Nov 12")
    expect(copy.querySelector('time[datetime="2026-11-12"]')?.textContent).toBe(
      "Nov 12"
    )
  })

  test("says when the Range has no gap day", async () => {
    const host = document.createElement("div")
    host.innerHTML = await renderAt("/stocks/BBCA", () =>
      chart(
        undefined,
        undefined,
        DAYS,
        DAYS.map(() => true)
      )
    )
    expect(texts(textCopy(host), "p")).toContain("Gap days: none")
  })

  test("reads the selection's first and last days and its day count, or none", async () => {
    expect(texts(textCopy(await parse()), "p")).toContain("Selection: none")
    const copy = textCopy(await parse(undefined, [1, 3]))
    expect(texts(copy, "p")).toContain("Selection: Nov 11 – Nov 13, 3 days")
    const selection = [...copy.querySelectorAll("p")].find((line) =>
      line.textContent.startsWith("Selection:")
    )
    expect(
      [...(selection?.querySelectorAll("time") ?? [])].map((time) =>
        time.getAttribute("datetime")
      )
    ).toStrictEqual(["2026-11-11", "2026-11-13"])
  })

  test("lists each ex-date's marker by its day and tag, or none", async () => {
    expect(texts(textCopy(await parse()), "p")).toContain("Ex-dates: none")
    const host = document.createElement("div")
    host.innerHTML = await renderAt("/stocks/BBCA", () =>
      chart(undefined, undefined, DAYS, BUILT, CANDLES, {
        exDates: [
          {
            day: WibDate.make("2026-11-11"),
            kind: "split",
            oldShares: 1,
            newShares: 5,
            state: "adjusted",
          },
          {
            day: WibDate.make("2026-11-13"),
            kind: "rights_issue",
            oldShares: 9,
            newShares: 1,
            state: "unadjusted",
          },
        ],
      })
    )
    expect(texts(textCopy(host), 'ul[aria-label="Ex-dates"] li')).toStrictEqual(
      ["Nov 11 SS 1:5", "Nov 13 HMETD 9:1 · not adjusted"]
    )
  })

  test("reads the days in view, the whole Range until the chart zooms", async () => {
    expect(texts(textCopy(await parse()), "p")).toContain(
      "In view: Nov 10 – Nov 13, 4 days"
    )
  })

  test("reads the last close and its move from the day before", async () => {
    expect(texts(textCopy(await parse()), "p")).toContain(
      "Last close: 9,350, up"
    )
  })

  test("reads the pinned day", async () => {
    const host = document.createElement("div")
    host.innerHTML = await renderAt("/stocks/BBCA", () => (
      <BrokerInventoryChart
        avgLines={[]}
        exDates={[]}
        onFocus={() => undefined}
        code={StockCode.make("BBCA")}
        days={DAYS}
        range={[WibDate.make("2026-11-10"), WibDate.make("2026-11-13")]}
        built={BUILT}
        candles={CANDLES}
        lines={[]}
        netAxis={{ measure: "lots", scale: "own" }}
        marked={3}
        pinned
        selection={undefined}
        onHover={() => undefined}
        onPin={() => undefined}
        onSelect={() => undefined}
        focus={undefined}
      />
    ))
    expect(texts(textCopy(host), "p")).toContain("Pinned day: Nov 13")
  })

  test("reads the hovered day, and nothing while no day is marked", async () => {
    expect(texts(textCopy(await parse()), "p").join()).not.toMatch(/day:/)
    expect(texts(textCopy(await parse(1)), "p")).toContain(
      "Hovered day: Nov 11"
    )
  })
})
