// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import type * as Router from "@tanstack/react-router"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { mountAt } from "../../support/render-at"
import BrokerInventoryCanvas from "@/components/stocks/broker-inventory-canvas"
import type {
  DaySpan,
  ShownAvgLine,
} from "@/components/stocks/broker-inventory-chart"
import { BrokerPair, type LineKey } from "@/lib/broker-inventory"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// Lightweight Charts draws on a canvas happy-dom lacks. This stands in for
// its chart: day `d`'s middle sits at x 100·d + 50 on a time scale that
// starts at the chart's left edge, a price `p` at y (10,000 − p) / 5, and the
// first pane is 300 px tall. Each series keeps its type, pane, options,
// data and primitives.
const { charts, FakeSeries, fakeTimeScale, navigate, netAxis } = vi.hoisted(
  () => {
    type Primitive = {
      attached?: (parameter: Record<string, unknown>) => void
      updateAllViews?: () => void
      paneViews?: () => ReadonlyArray<{
        renderer: () => { draw: (target: unknown) => void } | null
      }>
      priceAxisViews?: () => ReadonlyArray<{
        coordinate: () => number
        text: () => string
      }>
      timeAxisViews?: () => ReadonlyArray<{
        coordinate: () => number
        text: () => string
      }>
    }
    const timeScale = {
      coordinateToLogical: (x: number) => x / 100 - 0.5,
      logicalToCoordinate: (logical: number) => logical * 100 + 50,
      getVisibleLogicalRange: () => ({ from: -0.5, to: 3.5 }),
      subscribeVisibleLogicalRangeChange() {},
      subscribeSizeChange() {},
      unsubscribeSizeChange() {},
      unsubscribeVisibleLogicalRangeChange() {},
      options: () => ({ barSpacing: 100 }),
      applyOptions() {},
      fitContent() {},
      width: () => 400,
    }
    class Series {
      data: ReadonlyArray<Record<string, unknown>> = []
      readonly primitives: Array<Primitive> = []
      readonly priceLines: Array<Record<string, unknown>> = []
      constructor(
        readonly type: string,
        readonly options: Record<string, unknown>,
        readonly pane: number,
        readonly chart: unknown
      ) {}
      setData(data: ReadonlyArray<Record<string, unknown>>) {
        this.data = data
      }
      applyOptions(options: Record<string, unknown>) {
        Object.assign(this.options, options)
      }
      priceScale() {
        return { applyOptions() {} }
      }
      attachPrimitive(primitive: Primitive) {
        this.primitives.push(primitive)
        primitive.attached?.({
          chart: this.chart,
          series: this,
          requestUpdate() {},
        })
      }
      detachPrimitive() {}
      priceToCoordinate(price: number) {
        return (10_000 - price) / 5
      }
      coordinateToPrice(y: number) {
        return 10_000 - y * 5
      }
      getPane() {
        return { getHeight: () => (this.pane === 0 ? 300 : 60) }
      }
      createPriceLine(options: Record<string, unknown>) {
        this.priceLines.push(options)
        return options
      }
      // A removed chart's series asserts, as the library's does.
      removePriceLine() {
        if ((this.chart as { removed?: boolean }).removed)
          throw new Error("Value is undefined")
      }
    }
    const made: Array<{
      options: Record<string, unknown>
      series: Array<Series>
      removed: boolean
    }> = []
    return {
      charts: made,
      FakeSeries: Series,
      fakeTimeScale: timeScale,
      navigate: vi.fn<(to: unknown) => void>(),
      // The left net axis' width, 0 unless a test widens it.
      netAxis: { width: 0 },
    }
  }
)

// A candle opens its day through the router.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  useNavigate: () => navigate,
}))

vi.mock("lightweight-charts", () => {
  return {
    CandlestickSeries: "candlestick",
    HistogramSeries: "histogram",
    LineSeries: "line",
    LineStyle: { Solid: 0, Dotted: 1, Dashed: 2 },
    CrosshairMode: { Normal: 0 },
    createChart: (_element: HTMLElement, options: Record<string, unknown>) => {
      const made = {
        options,
        series: [] as Array<InstanceType<typeof FakeSeries>>,
        removed: false,
      }
      charts.push(made)
      const chart = {
        timeScale: () => fakeTimeScale,
        priceScale: () => ({ width: () => netAxis.width, applyOptions() {} }),
        panes: () => [
          { getHeight: () => 300, setStretchFactor() {} },
          { getHeight: () => 60, setStretchFactor() {} },
        ],
        addSeries: (
          type: string,
          seriesOptions: Record<string, unknown>,
          pane = 0
        ) => {
          const added = new FakeSeries(type, { ...seriesOptions }, pane, chart)
          made.series.push(added)
          return added
        },
        removed: false,
        removeSeries: (gone: InstanceType<typeof FakeSeries>) => {
          if (chart.removed) throw new Error("Value is undefined")
          made.series.splice(made.series.indexOf(gone), 1)
        },
        applyOptions() {},
        remove: () => {
          made.removed = true
          chart.removed = true
        },
      }
      return chart
    },
  }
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
const LINES = [
  {
    key: BrokerPair.make("YP.D"),
    broker: BrokerCode.make("YP"),
    investorType: "D" as const,
    buyer: true,
    color: "var(--semantic-info)",
    values: [100, 200, 200, 400],
  },
  {
    key: BrokerPair.make("AK.F"),
    broker: BrokerCode.make("AK"),
    investorType: "F" as const,
    buyer: false,
    color: "var(--semantic-down)",
    values: [-100, -2_000, -2_000, -2_370],
  },
]

interface Props {
  readonly marked?: number
  readonly pinned?: boolean
  readonly selection?: DaySpan
  readonly onHover?: (day: number | undefined) => void
  readonly onPin?: (day: number) => void
  readonly onSelect?: (span: DaySpan) => void
  readonly onPrice?: (price: string | undefined) => void
  readonly onNetAxis?: (width: number) => void
  readonly avgLines?: ReadonlyArray<ShownAvgLine>
  readonly onFocus?: (key: LineKey | undefined) => void
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  charts.length = 0
  netAxis.width = 0
  navigate.mockClear()
  document.documentElement.style.setProperty("--semantic-info", "#7dbcf5")
  document.documentElement.style.setProperty("--semantic-down", "#ff7987")
  document.documentElement.style.setProperty("--semantic-warning", "#f4c36e")
  document.documentElement.style.setProperty("--accent-primary", "#55d9c7")
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

const mount = (props: Props = {}) =>
  mountAt(root, "/stocks/BBCA", () => (
    <BrokerInventoryCanvas
      code={StockCode.make("BBCA")}
      days={DAYS}
      built={BUILT}
      candles={CANDLES}
      lines={LINES}
      marked={props.marked}
      pinned={props.pinned ?? false}
      selection={props.selection}
      onHover={props.onHover ?? (() => undefined)}
      onPin={props.onPin ?? (() => undefined)}
      onSelect={props.onSelect ?? (() => undefined)}
      onPrice={props.onPrice ?? (() => undefined)}
      onNetAxis={props.onNetAxis ?? (() => undefined)}
      avgLines={props.avgLines ?? []}
      onFocus={props.onFocus ?? (() => undefined)}
    />
  ))

const chart = () => {
  const made = charts.at(-1)
  if (made === undefined) throw new Error("no chart")
  return made
}
const ofType = (type: string) =>
  chart().series.filter((series) => series.type === type)
const candleSeries = () => {
  const [series] = ofType("candlestick")
  if (series === undefined) throw new Error("no candles")
  return series
}

// The chart's host: the element the pointer lands on.
const host = () => {
  const element = container.querySelector("[data-chart-host]")
  if (element === null) throw new Error("no host")
  return element
}

const fire = (type: string, x: number, y: number, button = 0) =>
  act(() => {
    host().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        clientX: x,
        clientY: y,
        button,
        pointerId: 1,
      })
    )
  })
// React reads a leave from the pointer going out to another element.
const leave = () =>
  act(() => {
    host().dispatchEvent(
      new PointerEvent("pointerout", {
        bubbles: true,
        relatedTarget: document.body,
      })
    )
  })
// Day `day`'s middle.
const dayX = (day: number) => day * 100 + 50

// What a series' primitives draw: each filled rectangle's colour and its x
// span, in bitmap pixels at a pixel ratio of 1.
const fills = (series: InstanceType<typeof FakeSeries>) => {
  const drawn: Array<{ color: string; from: number; to: number }> = []
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    fillRect(x: number, _y: number, width: number) {
      drawn.push({ color: String(this.fillStyle), from: x, to: x + width })
    },
    strokeRect() {},
    setLineDash() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fillText() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    measureText: () => ({ width: 20 }),
  }
  const target = {
    useBitmapCoordinateSpace: (
      draw: (scope: Record<string, unknown>) => void
    ) =>
      draw({
        context,
        horizontalPixelRatio: 1,
        verticalPixelRatio: 1,
        bitmapSize: { width: 400, height: 300 },
        mediaSize: { width: 400, height: 300 },
      }),
    useMediaCoordinateSpace: (draw: (scope: Record<string, unknown>) => void) =>
      draw({ context, mediaSize: { width: 400, height: 300 } }),
  }
  for (const primitive of series.primitives) {
    primitive.updateAllViews?.()
    for (const view of primitive.paneViews?.() ?? [])
      view.renderer()?.draw(target)
  }
  return drawn
}

describe("BrokerInventoryCanvas", () => {
  test("draws the candles on the right price scale, hollow when up, with no candle on the gap day", async () => {
    await mount()
    const series = candleSeries()
    expect(series.pane).toBe(0)
    expect(series.options.priceScaleId ?? "right").toBe("right")
    expect(series.options.upColor).toBe("transparent")
    expect(series.options.borderUpColor).not.toBe("transparent")
    expect(series.options.downColor).toBe(series.options.borderDownColor)
    // The gap day stays on the time axis as whitespace, so a day's place on
    // the axis is its index.
    expect(series.data).toStrictEqual([
      {
        time: "2026-11-10",
        open: 9_000,
        high: 9_150,
        low: 8_950,
        close: 9_100,
      },
      {
        time: "2026-11-11",
        open: 9_100,
        high: 9_200,
        low: 9_050,
        close: 9_050,
      },
      { time: "2026-11-12" },
      {
        time: "2026-11-13",
        open: 9_150,
        high: 9_400,
        low: 9_100,
        close: 9_350,
      },
    ])
  })

  test("draws volume in a pane of its own, each bar coloured by its candle", async () => {
    await mount()
    const [volume] = ofType("histogram")
    expect(volume?.pane).toBe(1)
    const bars = volume?.data ?? []
    expect(bars.map(({ value }) => value)).toStrictEqual([
      1_000,
      400,
      undefined,
      2_500,
    ])
    // Up, down, up.
    expect(bars[0]?.color).toBe(bars[3]?.color)
    expect(bars[0]?.color).not.toBe(bars[1]?.color)
  })

  test("draws each line on the left net scale in its colour, resolved for the canvas", async () => {
    await mount()
    const lines = ofType("line")
    expect(lines.map(({ options }) => options.priceScaleId)).toStrictEqual([
      "left",
      "left",
    ])
    expect(lines.map(({ options }) => options.color)).toStrictEqual([
      "#7dbcf5",
      "#ff7987",
    ])
    expect(lines[0]?.data.map(({ value }) => value)).toStrictEqual([
      100, 200, 200, 400,
    ])
  })

  test("leaves a line's segments into and out of a gap day to the dotted crossing", async () => {
    await mount()
    const [line] = ofType("line")
    // A point's colour is its segment to the next day's: day 1 → 2 and
    // 2 → 3 touch the gap.
    expect(line?.data.map(({ color }) => color)).toStrictEqual([
      "#7dbcf5",
      "transparent",
      "transparent",
      "#7dbcf5",
    ])
  })

  test("tags each line on the net axis at its last value, pushed apart", async () => {
    await mount()
    const tags = ofType("line").flatMap((series) =>
      series.primitives.flatMap((primitive) => {
        primitive.updateAllViews?.()
        return (primitive.priceAxisViews?.() ?? []).map((view) => ({
          text: view.text(),
          y: view.coordinate(),
        }))
      })
    )
    expect(tags.map(({ text }) => text).sort()).toStrictEqual([
      "AK [F] −2.37K",
      "YP [D] +400",
    ])
  })

  test("reports the net axis' width, where the legend starts, once drawn", async () => {
    const widths: Array<number> = []
    await mount({ onNetAxis: (width) => widths.push(width) })
    expect(widths.at(-1)).toBe(0)
  })

  test("tags the last close in the colour of its move", async () => {
    await mount()
    const [close] = candleSeries().priceLines
    expect(close?.price).toBe(9_350)
    expect(close?.axisLabelVisible).toBe(true)
  })

  test("draws each Avg line dashed on the candles, in its line's colour, tagged", async () => {
    await mount({
      avgLines: [
        {
          key: BrokerPair.make("AK.F"),
          side: "buy",
          price: 9_245,
          label: "AK [F] avg buy 9,245",
          color: "var(--semantic-down)",
        },
      ],
    })
    expect(candleSeries().priceLines).toContainEqual(
      expect.objectContaining({
        price: 9_245,
        color: "#ff7987",
        lineStyle: 2,
        axisLabelVisible: true,
        title: "AK [F] avg buy 9,245",
      })
    )
  })

  test("the pointer on a line's tag on the net axis focuses that line, and off it unfocuses", async () => {
    netAxis.width = 60
    const onFocus = vi.fn<(key: LineKey | undefined) => void>()
    await mount({ onFocus })
    const tags = ofType("line").flatMap((series) =>
      series.primitives.flatMap((primitive) => {
        primitive.updateAllViews?.()
        return (primitive.priceAxisViews?.() ?? []).map((view) => ({
          text: view.text(),
          y: view.coordinate(),
        }))
      })
    )
    const ak = tags.find(({ text }) => text.startsWith("AK"))
    if (ak === undefined) throw new Error("no AK tag")
    fire("pointermove", 30, ak.y)
    expect(onFocus).toHaveBeenLastCalledWith("AK.F")
    // Into the plot, off the axis.
    fire("pointermove", 200, ak.y)
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    fire("pointermove", 30, ak.y)
    act(() => {
      host().dispatchEvent(new PointerEvent("pointerleave"))
    })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    expect(onFocus).toHaveBeenCalledTimes(4)
  })

  test("shades the gap day amber and a selection teal", async () => {
    await mount({ selection: [0, 1] })
    const drawn = fills(candleSeries())
    // Day 2's whole column, 200 to 300 px, amber at 15%, and days 0–1's,
    // 0 to 200 px, teal at 10%.
    expect(drawn).toContainEqual({ color: "#f4c36e26", from: 200, to: 300 })
    expect(drawn).toContainEqual({ color: "#55d9c71a", from: 0, to: 200 })
  })

  test("hovering reads the day under the pointer and its price over the net plot; leaving clears both", async () => {
    const onHover = vi.fn<(day: number | undefined) => void>()
    const onPrice = vi.fn<(price: string | undefined) => void>()
    await mount({ onHover, onPrice })
    fire("pointermove", dayX(1), 100)
    expect(onHover).toHaveBeenLastCalledWith(1)
    expect(onPrice).toHaveBeenLastCalledWith("9,500")
    // Past the last day, the crosshair holds on it.
    fire("pointermove", 4_000, 100)
    expect(onHover).toHaveBeenLastCalledWith(3)
    // Under the net plot, over the volume: no price.
    fire("pointermove", dayX(3), 330)
    expect(onPrice).toHaveBeenLastCalledWith(undefined)
    leave()
    expect(onHover).toHaveBeenLastCalledWith(undefined)
    expect(onPrice).toHaveBeenLastCalledWith(undefined)
  })

  test("a click on empty space pins its day; a right button doesn't", async () => {
    const onPin = vi.fn<(day: number) => void>()
    await mount({ onPin })
    fire("pointerdown", dayX(1), 30)
    fire("pointerup", dayX(1), 30)
    expect(onPin).toHaveBeenCalledExactlyOnceWith(1)
    fire("pointerdown", dayX(0), 30, 2)
    fire("pointerup", dayX(0), 30, 2)
    expect(onPin).toHaveBeenCalledOnce()
  })

  test("a click on a candle's body opens its day in Market Live Waves, pinning nothing", async () => {
    const onPin = vi.fn<(day: number) => void>()
    await mount({ onPin })
    // Nov 13's body runs from 9,150 to 9,350: y 130 to 170.
    fire("pointerdown", dayX(3), 150)
    fire("pointerup", dayX(3), 150)
    expect(onPin).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      to: "/market-live",
      search: { code: "BBCA", day: "2026-11-13" },
    })
  })

  test("a drag selects its days, shades them while it runs, keeps the hover, and neither pins nor opens a day", async () => {
    const onSelect = vi.fn<(span: DaySpan) => void>()
    const onPin = vi.fn<(day: number) => void>()
    const onHover = vi.fn<(day: number | undefined) => void>()
    await mount({ onSelect, onPin, onHover })
    // From the body of Nov 13's candle back to Nov 10.
    fire("pointerdown", dayX(3), 150)
    fire("pointermove", dayX(2), 150)
    fire("pointermove", dayX(0), 150)
    expect(fills(candleSeries())).toContainEqual({
      color: "#55d9c71a",
      from: 0,
      to: 400,
    })
    // Leaving mid-drag keeps the hovered day.
    leave()
    expect(onHover).toHaveBeenLastCalledWith(0)
    fire("pointerup", dayX(0), 150)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith([0, 3])
    expect(onPin).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(
      fills(candleSeries()).filter(({ color }) => color === "#55d9c71a")
    ).toStrictEqual([])
  })

  test("a cancelled press neither selects nor pins", async () => {
    const onSelect = vi.fn<(span: DaySpan) => void>()
    const onPin = vi.fn<(day: number) => void>()
    await mount({ onSelect, onPin })
    fire("pointerdown", dayX(0), 30)
    fire("pointermove", dayX(3), 30)
    fire("pointercancel", dayX(3), 30)
    fire("pointerup", dayX(3), 30)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onPin).not.toHaveBeenCalled()
  })

  test("removes its chart when it unmounts, its lines and Avg lines with it", async () => {
    await mount({
      avgLines: [
        {
          key: BrokerPair.make("YP.D"),
          side: "buy",
          price: 9_000,
          label: "YP [D] avg buy 9,000",
          color: "var(--semantic-info)",
        },
      ],
    })
    act(() => root.unmount())
    expect(chart().removed).toBe(true)
    root = createRoot(container)
  })
})
