// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { mountAt, renderAt } from "../../support/render-at"
import {
  BrokerInventoryChart,
  type DaySpan,
} from "@/components/stocks/broker-inventory-chart"
import { BrokerPair } from "@/lib/broker-inventory"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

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
    marked={marked}
    pinned={false}
    selection={selection}
    measure="lots"
    onHover={handlers.onHover ?? (() => undefined)}
    onPin={handlers.onPin ?? (() => undefined)}
    onSelect={handlers.onSelect ?? (() => undefined)}
    code={StockCode.make("BBCA")}
    days={days}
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

const count = (html: string, pattern: RegExp) =>
  [...html.matchAll(pattern)].length

const num = (element: Element | null, name: string) =>
  Number(element?.getAttribute(name))

// A tag's centre: its rect's middle.
const tagCentre = (svg: Element, kind: string) => {
  const rect = svg.querySelector(`[data-tag="${kind}"] rect`)
  if (rect === null) return undefined
  return {
    x: num(rect, "x") + num(rect, "width") / 2,
    y: num(rect, "y") + num(rect, "height") / 2,
  }
}

const priceTickYs = (svg: Element) =>
  [...svg.querySelectorAll("[data-price-axis] text")].map(
    (text) => num(text, "y") - 3
  )

const dayLabelXs = (svg: Element) =>
  [...svg.querySelectorAll("[data-day-axis] text")].map((text) =>
    num(text, "x")
  )

describe("BrokerInventoryChart", () => {
  test("links each built day's candle to that recorded day in Market Live Waves", async () => {
    const html = await render()
    const hrefs = [...html.matchAll(/href="([^"]*market-live[^"]*)"/g)].map(
      ([, href]) => href?.replaceAll("&amp;", "&")
    )
    expect(hrefs).toStrictEqual([
      "/market-live?code=BBCA&day=2026-11-10",
      "/market-live?code=BBCA&day=2026-11-11",
      "/market-live?code=BBCA&day=2026-11-13",
    ])
    expect(html).toContain('aria-label="Open Nov 13 in Market Live Waves"')
  })

  test("draws a volume bar for each candle and none for the gap", async () => {
    const html = await render()
    expect(count(html, /data-volume="/g)).toBe(3)
    expect(html).not.toContain('data-volume="2"')
  })

  test("draws volume in its own strip under the net plot, about 15% of the chart's height", async () => {
    const host = await parse()
    const svg = host.querySelector("svg")
    const height = num(svg, "height")
    const bars = [...host.querySelectorAll("[data-volume]")]
    const tallest = Math.max(...bars.map((bar) => num(bar, "height")))
    expect(tallest / height).toBeGreaterThan(0.13)
    expect(tallest / height).toBeLessThan(0.17)
    const stripTop = Math.min(...bars.map((bar) => num(bar, "y")))
    // Every wick ends above the strip, and every line point too.
    for (const wick of host.querySelectorAll("[data-candles] line"))
      expect(num(wick, "y2")).toBeLessThan(stripTop)
    const path = host.querySelector("[data-broker] path")?.getAttribute("d")
    for (const [, y] of path?.matchAll(/,([\d.]+)/g) ?? [])
      expect(Number(y)).toBeLessThan(stripTop)
  })

  test("colours each volume bar by its candle", async () => {
    const host = await parse()
    const bar = (day: number) =>
      host.querySelector(`[data-volume="${day}"]`)?.getAttribute("class")
    expect(bar(0)).toContain("fill-up")
    expect(bar(1)).toContain("fill-down")
    expect(bar(3)).toContain("fill-up")
  })

  test("labels the candles' prices on the right-hand axis", async () => {
    const html = await render()
    expect(html).toMatch(/data-price-axis="">.*>9,000<.*>9,200</)
  })

  test("labels a line's end with its broker code and investor type", async () => {
    const host = await parse()
    const line = host.querySelector('[data-broker="YP"]')
    expect(line?.getAttribute("data-investor-type")).toBe("D")
    expect(line?.querySelector("text")?.textContent).toBe("YP[D]")
  })

  test("draws full-strength candles over the broker lines, hollow when up and filled when down", async () => {
    const html = await render()
    expect(html.indexOf("data-broker")).toBeGreaterThan(-1)
    expect(html.indexOf("data-candles")).toBeGreaterThan(
      html.indexOf("data-broker")
    )
    const host = await parse()
    const candles = host.querySelector("[data-candles]")
    expect(candles?.getAttribute("opacity")).toBeNull()
    const body = (day: string) =>
      host.querySelector(`a[href$="day=${day}"] rect`)
    // Nov 10 closes over its open, Nov 11 under it.
    expect(body("2026-11-10")?.getAttribute("class")).toContain("fill-card")
    expect(body("2026-11-10")?.getAttribute("stroke")).toBe("currentColor")
    expect(body("2026-11-11")?.getAttribute("fill")).toBe("currentColor")
  })

  test("draws a gap day as an amber dashed band", async () => {
    const host = await parse()
    const band = host.querySelector("[data-gap] rect")
    expect(band?.getAttribute("class")).toContain("warning")
    expect(band?.getAttribute("stroke-dasharray")).toBeTruthy()
  })

  test("shades a selection teal over the gap bands and under the lines, and marks the hovered day", async () => {
    const plain = await render()
    expect(plain).not.toContain("data-selection")
    expect(plain).not.toContain("data-marker")
    const html = await render(3, [1, 3])
    const at = (name: string) => html.indexOf(name)
    expect(at("data-gap")).toBeLessThan(at("data-selection"))
    expect(at("data-selection")).toBeLessThan(at("data-broker"))
    expect(at("data-broker")).toBeLessThan(at("data-candles"))
    const host = await parse(3, [1, 3])
    expect(
      host.querySelector("[data-selection]")?.getAttribute("class")
    ).toContain("primary")
    expect(html).toContain('data-marker="hover"')
  })

  test("tags the last close, coloured by its move from the day before, and skips price ticks within 14 px of it", async () => {
    const host = await parse()
    const svg = host.querySelector("svg")
    if (svg === null) throw new Error("no chart")
    const tag = svg.querySelector('[data-tag="close"]')
    expect(tag?.textContent).toBe("9,350")
    // 9,350 closes over 9,050.
    expect(tag?.querySelector("rect")?.getAttribute("class")).toContain(
      "fill-up"
    )
    const y = tagCentre(svg, "close")?.y ?? 0
    for (const tick of priceTickYs(svg))
      expect(Math.abs(tick - y)).toBeGreaterThan(14)
  })

  test("tags the marked day's date under the crosshair, and skips day labels within 56 px of it", async () => {
    const host = await parse(3)
    const svg = host.querySelector("svg")
    if (svg === null) throw new Error("no chart")
    expect(svg.querySelector('[data-tag="date"]')?.textContent).toBe("Nov 13")
    const x = tagCentre(svg, "date")?.x ?? 0
    for (const label of dayLabelXs(svg))
      expect(Math.abs(label - x)).toBeGreaterThan(56)
    // Without a marked day, every label shows.
    const plain = await parse()
    expect(plain.querySelector('[data-tag="date"]')).toBeNull()
    expect(dayLabelXs(plain).length).toBeGreaterThan(dayLabelXs(svg).length)
  })
})

// The net axis's labels' and the volume strip's label's text y, from a
// chart of one line over `values`.
const axisLabels = async (values: ReadonlyArray<number>) => {
  const host = document.createElement("div")
  host.innerHTML = await renderAt("/stocks/BBCA", () => (
    <BrokerInventoryChart
      marked={undefined}
      pinned={false}
      selection={undefined}
      measure="lots"
      onHover={() => undefined}
      onPin={() => undefined}
      onSelect={() => undefined}
      code={StockCode.make("BBCA")}
      days={DAYS}
      built={BUILT}
      candles={CANDLES}
      lines={[
        {
          key: BrokerPair.make("YP.D"),
          broker: BrokerCode.make("YP"),
          investorType: "D",
          color: "red",
          values,
        },
      ]}
    />
  ))
  return {
    net: [...host.querySelectorAll("[data-net-axis] text")].map((text) => ({
      label: text.textContent,
      y: num(text, "y"),
    })),
    volume: host.querySelector("[data-volume-label]"),
  }
}

describe("BrokerInventoryChart's left axis", () => {
  test("leaves out the lowest net label where it would touch the volume strip's", async () => {
    const { net, volume } = await axisLabels([-10_000, -4_000, 2_000, 6_000])
    expect(volume?.textContent).toBe("2.5 K")
    const volumeY = num(volume, "y")
    for (const { y } of net) expect(Math.abs(y - volumeY)).toBeGreaterThan(16)
    expect(net.map(({ label }) => label)).not.toContain("−10 K")
    expect(net.map(({ label }) => label)).toContain("−5 K")
  })

  test("keeps a lowest net label of 0 and leaves out the volume strip's", async () => {
    const { net, volume } = await axisLabels([100, 200, 300, 400])
    expect(net.map(({ label }) => label)).toContain("0")
    expect(volume).toBeNull()
  })
})

describe("BrokerInventoryChart's crosshair", () => {
  let container: HTMLDivElement
  let root: Root
  let width = 900
  // Unset, the container reports no height, as before layout.
  let height: number | undefined

  beforeEach(() => {
    height = undefined
    container = document.createElement("div")
    document.body.append(container)
    root = createRoot(container)
    // The container reports `width`; the SVG is drawn at its own size.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(
          private readonly report: (
            entries: Array<{ contentRect: { width: number; height: number } }>
          ) => void
        ) {}
        observe() {
          this.report([{ contentRect: { width, height: height ?? 0 } }])
        }
        disconnect() {}
      }
    )
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: SVGElement) {
        const w = Number(this.getAttribute("width"))
        const h = Number(this.getAttribute("height"))
        return DOMRect.fromRect({ x: 0, y: 0, width: w, height: h })
      }
    )
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const svg = () => {
    const element = container.querySelector("svg")
    if (element === null) throw new Error("no chart")
    return element
  }

  const fire = (
    type: string,
    x: number,
    y: number,
    target: Element = svg(),
    button = 0
  ) =>
    act(() => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          button,
          pointerId: 1,
        })
      )
    })

  const hover = (x: number, y: number) => fire("pointermove", x, y)

  // React reads a leave from the pointer going out to another element.
  const leave = () =>
    act(() => {
      svg().dispatchEvent(
        new PointerEvent("pointerout", {
          bubbles: true,
          relatedTarget: document.body,
        })
      )
    })

  // The x of a day's middle on the four-day chart at `width`, from its
  // volume bar.
  const dayX = (day: number) => {
    const bar = svg().querySelector(`[data-volume="${day}"]`)
    return num(bar, "x") + num(bar, "width") / 2
  }

  const mountHandled = async (handlers: Handlers) =>
    mountAt(root, "/stocks/BBCA", () =>
      chart(undefined, undefined, DAYS, BUILT, CANDLES, handlers)
    )

  test("draws at its container's height, the volume strip still about 15% of it", async () => {
    height = 640
    await mountHandled({})
    expect(num(svg(), "height")).toBe(640)
    const bars = [...svg().querySelectorAll("[data-volume]")]
    const tallest = Math.max(...bars.map((bar) => num(bar, "height")))
    expect(tallest / 640).toBeGreaterThan(0.13)
    expect(tallest / 640).toBeLessThan(0.17)
  })

  test("hovering reads the day under the pointer, and leaving clears it", async () => {
    const onHover = vi.fn<(day: number | undefined) => void>()
    await mountHandled({ onHover })
    hover(dayX(1), 100)
    expect(onHover).toHaveBeenLastCalledWith(1)
    hover(dayX(3), 100)
    expect(onHover).toHaveBeenLastCalledWith(3)
    leave()
    expect(onHover).toHaveBeenLastCalledWith(undefined)
  })

  test("a click on empty space pins its day; a right button or a candle's body doesn't", async () => {
    const onPin = vi.fn<(day: number) => void>()
    await mountHandled({ onPin })
    fire("pointerdown", dayX(1), 30)
    fire("pointerup", dayX(1), 30)
    expect(onPin).toHaveBeenCalledExactlyOnceWith(1)
    fire("pointerdown", dayX(0), 30, svg(), 2)
    fire("pointerup", dayX(0), 30, svg(), 2)
    const body = svg().querySelector('a[href$="day=2026-11-13"] rect')
    if (body === null) throw new Error("no candle")
    fire("pointerdown", dayX(3), 30, body)
    fire("pointerup", dayX(3), 30, body)
    expect(onPin).toHaveBeenCalledOnce()
  })

  test("a drag selects its days, shades them while it runs, keeps the hover, and neither pins nor follows a link", async () => {
    const onSelect = vi.fn<(span: DaySpan) => void>()
    const onPin = vi.fn<(day: number) => void>()
    const onHover = vi.fn<(day: number | undefined) => void>()
    await mountHandled({ onSelect, onPin, onHover })
    const body = svg().querySelector('a[href$="day=2026-11-10"] rect')
    if (body === null) throw new Error("no candle")
    fire("pointerdown", dayX(0), 30, body)
    fire("pointermove", dayX(1), 30)
    fire("pointermove", dayX(3), 30)
    expect(svg().querySelector("[data-selection]")).not.toBeNull()
    // Leaving mid-drag keeps the hovered day.
    leave()
    expect(onHover).toHaveBeenLastCalledWith(3)
    fire("pointerup", dayX(3), 30)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith([0, 3])
    expect(svg().querySelector("[data-selection]")).toBeNull()
    const click = new MouseEvent("click", { bubbles: true, cancelable: true })
    act(() => {
      body.dispatchEvent(click)
    })
    expect(click.defaultPrevented).toBe(true)
    expect(onPin).not.toHaveBeenCalled()
  })

  test("a cancelled press neither selects nor pins", async () => {
    const onSelect = vi.fn<(span: DaySpan) => void>()
    const onPin = vi.fn<(day: number) => void>()
    await mountHandled({ onSelect, onPin })
    fire("pointerdown", dayX(0), 30)
    fire("pointermove", dayX(3), 30)
    fire("pointercancel", dayX(3), 30)
    fire("pointerup", dayX(3), 30)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onPin).not.toHaveBeenCalled()
    expect(svg().querySelector("[data-selection]")).toBeNull()
  })

  test("draws at its container's width, down to 320 px", async () => {
    width = 1440
    await mountHandled({})
    expect(num(svg(), "width")).toBe(1440)
    width = 200
    await mountHandled({})
    expect(num(svg(), "width")).toBe(320)
  })

  // A quarter year of days, every one built, rising a tick a day.
  const days = Array.from({ length: 63 }, (_, day) =>
    WibDate.make(
      new Date(Date.UTC(2026, 8, 1) + day * 86_400_000)
        .toISOString()
        .slice(0, 10)
    )
  )
  const candles: CandleColumns = {
    day: days.map((_, day) => day),
    open: days.map((_, day) => 9_000 + day * 25),
    high: days.map((_, day) => 9_050 + day * 25),
    low: days.map((_, day) => 8_975 + day * 25),
    close: days.map((_, day) => 9_025 + day * 25),
    volume: days.map((_, day) => 1_000 + day * 10),
    value: days.map(() => 0),
    trades: days.map(() => 0),
  }

  test("the text copy reads the crosshair's price over the net plot, and drops it when the pointer leaves", async () => {
    await mountAt(root, "/stocks/BBCA", () =>
      chart(undefined, undefined, DAYS, BUILT, CANDLES)
    )
    const crosshair = () =>
      texts(textCopy(container), "p").find((text) =>
        text?.startsWith("Crosshair price")
      )
    expect(crosshair()).toBeUndefined()
    hover(400, 150)
    expect(crosshair()).toMatch(/^Crosshair price: 9,\d\d\d$/)
    // Over the volume strip, under the net plot: no price.
    hover(400, 400)
    expect(crosshair()).toBeUndefined()
    hover(400, 150)
    leave()
    expect(crosshair()).toBeUndefined()
  })

  test("tags the price under the pointer and drops it when the pointer leaves", async () => {
    await mountAt(root, "/stocks/BBCA", () =>
      chart(undefined, undefined, DAYS, BUILT, CANDLES)
    )
    expect(svg().querySelector('[data-tag="price"]')).toBeNull()
    hover(400, 150)
    const tag = svg().querySelector('[data-tag="price"]')
    expect(tag?.textContent).toMatch(/^9,\d\d\d$/)
    expect(tagCentre(svg(), "price")?.y).toBe(150)
    leave()
    expect(svg().querySelector('[data-tag="price"]')).toBeNull()
  })

  // The member's widths, from a phone's cover screen up to a 5K monitor.
  test.each([626, 884, 984, 1224, 1440, 5120])(
    "at %i px, no price tick or day label overlaps the tags",
    async (at) => {
      width = at
      for (let marked = 0; marked < days.length; marked += 7) {
        await mountAt(root, "/stocks/BBCA", () =>
          chart(
            marked,
            undefined,
            days,
            days.map(() => true),
            candles
          )
        )
        expect(num(svg(), "width")).toBe(at)
        const date = tagCentre(svg(), "date")?.x ?? Number.NaN
        for (const label of dayLabelXs(svg()))
          expect(Math.abs(label - date)).toBeGreaterThan(56)
        for (let y = 20; y < 320; y += 9) {
          hover(at / 2, y)
          const tags = [
            tagCentre(svg(), "close")?.y,
            tagCentre(svg(), "price")?.y,
          ].filter((tag) => tag !== undefined)
          for (const tick of priceTickYs(svg()))
            for (const tag of tags)
              expect(Math.abs(tick - tag)).toBeGreaterThan(14)
        }
      }
    }
  )
})

// The chart's text copy: what it draws, read without the drawing.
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
    expect(
      [...copy.querySelectorAll("time")].map((time) =>
        time.getAttribute("datetime")
      )
    ).toStrictEqual(["2026-11-12", "2026-11-11", "2026-11-13"])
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
        code={StockCode.make("BBCA")}
        days={DAYS}
        built={BUILT}
        candles={CANDLES}
        lines={[]}
        measure="lots"
        marked={3}
        pinned
        selection={undefined}
        onHover={() => undefined}
        onPin={() => undefined}
        onSelect={() => undefined}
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
