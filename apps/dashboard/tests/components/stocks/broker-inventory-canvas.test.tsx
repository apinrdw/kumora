// @vitest-environment happy-dom
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import type * as Router from "@tanstack/react-router"
import { act, useEffect, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { mountAt } from "../../support/render-at"
import BrokerInventoryCanvas from "@/components/stocks/broker-inventory-canvas"
import type { ShownAvgLine } from "@/components/stocks/broker-inventory-chart"
import type { DaySpan, LineKey } from "@/lib/broker-inventory"
import { BrokerPair, type Scale } from "@/lib/inventory-view"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// Lightweight Charts draws on a canvas happy-dom lacks. This stands in for
// its chart: a price `p` sits at y (10,000 − p) / 5, and the panes share
// 360 px: one pane takes all of it, a second the last 60. Each series keeps its type, pane, options, data and
// primitives. Its time scale is Lightweight Charts 5.2.1's with both edges
// fixed, less its last pixel: the visible logical range runs from the
// leftmost bar's middle to the rightmost's, half a bar inside the scale's
// edges, so the whole of the 4 days, 400 px wide, puts day `d`'s middle at
// x 100·d + 50.
const {
  charts,
  FakeSeries,
  fakeTimeScale,
  fakeScales,
  fakeScale,
  fakePaneHeights,
  navigate,
  netAxis,
} = vi.hoisted(() => {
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
  // The view, `from` to `to` in bars, starts on the whole of the 4 days and
  // tells its listeners each change at once.
  type Range = { from: number; to: number }
  const made: Array<{
    options: Record<string, unknown>
    applied: Array<Record<string, unknown>>
    series: Array<Series>
    removed: boolean
  }> = []
  const timeScale = {
    days: 4,
    view: { from: 0, to: 3 } as Range,
    listeners: [] as Array<(range: Range | null) => void>,
    sized: [] as Array<() => void>,
    fits: 0,
    spacing: () =>
      timeScale.size / (timeScale.view.to - timeScale.view.from + 1),
    // The bar whose column holds `x`.
    coordinateToLogical: (x: number) =>
      Math.ceil(timeScale.view.to - (timeScale.size - x) / timeScale.spacing()),
    // A whole bar's middle; the library answers 0 for a fraction.
    logicalToCoordinate: (logical: number) =>
      Number.isInteger(logical)
        ? timeScale.size -
          (timeScale.view.to - logical + 0.5) * timeScale.spacing()
        : 0,
    getVisibleLogicalRange: () => timeScale.view,
    // The library's base index: the last day any series has a value or a
    // candle on. Whitespace rows don't count (Lightweight Charts 5.2.1
    // keeps only plot rows, dist/lightweight-charts.development.mjs:11780,
    // and takes the last one's index, :11837), and with no plot row at all
    // it is day 0.
    baseIndex: () =>
      Math.max(
        0,
        ...(made.at(-1)?.series ?? []).map((series) =>
          series.data.reduce(
            (last, row, day) =>
              row.value !== undefined || row.open !== undefined ? day : last,
            -1
          )
        )
      ),
    // The time scale's `maxBarSpacing` option, 0 until the chart sets it.
    maxBarSpacing: 0,
    // As the library leaves it: its bar spacing clamped between the
    // narrowest that shows every bar (both edges fixed, :6574) and the
    // widest, `maxBarSpacing` or else half the scale (:6562), the widest
    // winning when they cross (:4061); inside the bars; and never right of
    // the base index: a fixed right edge holds the right offset at 0
    // (:6629), and that check runs after the left edge's. It tells its
    // listeners only a view that changed (:6662).
    setVisibleLogicalRange(range: Range) {
      const last = timeScale.days - 1
      const widest =
        timeScale.maxBarSpacing > 0
          ? timeScale.maxBarSpacing
          : timeScale.size / 2
      const width = Math.max(
        Math.min(range.to - range.from, last),
        timeScale.size / widest - 1
      )
      const to = Math.min(timeScale.baseIndex(), Math.max(range.to, width))
      if (timeScale.view.from === to - width && timeScale.view.to === to) return
      timeScale.view = { from: to - width, to }
      for (const listener of timeScale.listeners) listener(timeScale.view)
    },
    subscribeVisibleLogicalRangeChange(
      listener: (range: Range | null) => void
    ) {
      timeScale.listeners.push(listener)
    },
    unsubscribeVisibleLogicalRangeChange(
      listener: (range: Range | null) => void
    ) {
      timeScale.listeners.splice(timeScale.listeners.indexOf(listener), 1)
    },
    subscribeSizeChange(listener: () => void) {
      timeScale.sized.push(listener)
    },
    unsubscribeSizeChange(listener: () => void) {
      timeScale.sized.splice(timeScale.sized.indexOf(listener), 1)
    },
    options: () => ({ barSpacing: timeScale.spacing() }),
    applyOptions(options: { maxBarSpacing?: number }) {
      if (options.maxBarSpacing !== undefined)
        timeScale.maxBarSpacing = options.maxBarSpacing
    },
    fitContent() {
      timeScale.fits += 1
      timeScale.setVisibleLogicalRange({ from: 0, to: timeScale.days - 1 })
    },
    size: 400,
    width: () => timeScale.size,
    height: () => 28,
  }
  // Each price scale's options and whether it fits its series.
  const scales = new Map<
    string,
    { autoScale: boolean; options: Record<string, unknown> }
  >()
  const scale = (id: string) => {
    const found = scales.get(id) ?? { autoScale: true, options: {} }
    scales.set(id, found)
    return found
  }
  // The chart's panes: one per pane any series is on, 360 px between them.
  const paneHeights = (all: ReadonlyArray<{ pane: number }>) => {
    const count = Math.max(1, ...all.map(({ pane }) => pane + 1))
    return count === 1 ? [360] : [300, ...Array<number>(count - 1).fill(60)]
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
      const id = this.options.priceScaleId
      const found = scale(typeof id === "string" ? id : "right")
      return {
        applyOptions(options: Record<string, unknown>) {
          Object.assign(found.options, options)
        },
      }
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
    // Its chart's series on its pane, in the order the pane paints them.
    private siblings() {
      const all = (this.chart as { all: Array<Series> }).all
      return all.filter((series) => series.pane === this.pane)
    }
    // As Lightweight Charts 5.2.1's: its index among its pane's series
    // (dist/lightweight-charts.development.mjs:12890), and a move to
    // another, clamped to the pane's (:5536).
    seriesOrder() {
      return this.siblings().indexOf(this)
    }
    setSeriesOrder(order: number) {
      const all = (this.chart as { all: Array<Series> }).all
      const siblings = this.siblings().filter((series) => series !== this)
      siblings.splice(Math.min(Math.max(order, 0), siblings.length), 0, this)
      const others = all.filter((series) => series.pane !== this.pane)
      all.splice(0, all.length, ...others, ...siblings)
    }
    priceToCoordinate(price: number) {
      return (10_000 - price) / 5
    }
    coordinateToPrice(y: number) {
      return 10_000 - y * 5
    }
    getPane() {
      const all = (this.chart as { all: Array<Series> }).all
      return { getHeight: () => paneHeights(all)[this.pane] ?? 0 }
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
  return {
    charts: made,
    FakeSeries: Series,
    fakeTimeScale: timeScale,
    fakeScales: scales,
    fakeScale: scale,
    fakePaneHeights: paneHeights,
    navigate: vi.fn<(to: unknown) => void>(),
    // The right net axis' width, 0 unless a test widens it; the price
    // axis on the left is 0 wide, so the net axis starts at the time
    // scale's right edge, x 400.
    netAxis: { width: 0 },
  }
})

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
        applied: [] as Array<Record<string, unknown>>,
        series: [] as Array<InstanceType<typeof FakeSeries>>,
        removed: false,
      }
      charts.push(made)
      const chart = {
        all: made.series,
        timeScale: () => fakeTimeScale,
        priceScale: (id: string) => {
          const found = fakeScale(id)
          return {
            width: () => (id === "right" ? netAxis.width : 0),
            applyOptions(next: Record<string, unknown>) {
              Object.assign(found.options, next)
            },
            setAutoScale(on: boolean) {
              found.autoScale = on
            },
          }
        },
        panes: () =>
          fakePaneHeights(made.series).map((height) => ({
            getHeight: () => height,
            setStretchFactor() {},
          })),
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
        applyOptions(next: Record<string, unknown>) {
          made.applied.push(next)
        },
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
  readonly onView?: (span: DaySpan) => void
  readonly days?: ReadonlyArray<WibDate>
  readonly range?: readonly [from: WibDate, to: WibDate]
  readonly lines?: typeof LINES
  // Shared unless a test says: the net axis' own behaviour.
  readonly scale?: Scale
  readonly candles?: CandleColumns
  readonly focus?: LineKey
  readonly avgLines?: ReadonlyArray<ShownAvgLine>
  readonly onFocus?: (key: LineKey | undefined) => void
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  charts.length = 0
  netAxis.width = 0
  Object.assign(fakeTimeScale, {
    days: 4,
    view: { from: 0, to: 3 },
    listeners: [],
    sized: [],
    fits: 0,
    size: 400,
    maxBarSpacing: 0,
  })
  Object.defineProperty(window, "devicePixelRatio", {
    value: 1,
    configurable: true,
  })
  fakeScales.clear()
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

// Renders the canvas again with other props.
let rerender: (props: Props) => void = () => undefined

function Harness({ initial }: { initial: Props }) {
  const [props, setProps] = useState(initial)
  useEffect(() => {
    rerender = setProps
  }, [])
  return (
    <BrokerInventoryCanvas
      code={StockCode.make("BBCA")}
      days={props.days ?? DAYS}
      range={
        props.range ?? [
          DAYS[0] ?? WibDate.make("2026-11-10"),
          WibDate.make("2026-11-13"),
        ]
      }
      built={BUILT}
      candles={props.candles ?? CANDLES}
      lines={props.lines ?? LINES}
      scale={props.scale ?? "shared"}
      marked={props.marked}
      pinned={props.pinned ?? false}
      selection={props.selection}
      onHover={props.onHover ?? (() => undefined)}
      onPin={props.onPin ?? (() => undefined)}
      onSelect={props.onSelect ?? (() => undefined)}
      onPrice={props.onPrice ?? (() => undefined)}
      onView={props.onView ?? (() => undefined)}
      focus={props.focus}
      avgLines={props.avgLines ?? []}
      exDates={[]}
      onFocus={props.onFocus ?? (() => undefined)}
    />
  )
}

const mount = (props: Props = {}) =>
  mountAt(root, "/stocks/BBCA", () => <Harness initial={props} />)

const chart = () => {
  const made = charts.at(-1)
  if (made === undefined) throw new Error("no chart")
  return made
}
const ofType = (type: string) =>
  chart().series.filter((series) => series.type === type)
// The plotted lines, on the right net scale.
const netLines = () =>
  ofType("line").filter(({ options }) => options.priceScaleId === "right")
// The plot pane's series bottom to top, as Lightweight Charts 5.2.1 paints
// them: in their order, but for a hovered one, which it paints last unless
// `hoveredSeriesOnTop` is off (:5519, :4191).
const painted = (hovered?: InstanceType<typeof FakeSeries>) => {
  const pane = chart().series.filter((series) => series.pane === 0)
  if (hovered === undefined || chart().options.hoveredSeriesOnTop === false)
    return pane
  return [...pane.filter((series) => series !== hovered), hovered]
}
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
// Finger `finger` on a touch screen.
const touch = (type: string, finger: number, x: number, y = 30) =>
  act(() => {
    host().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: finger,
        pointerType: "touch",
      })
    )
  })
// Below the pane, 360 px tall: the time axis.
const TIME_AXIS = 370
// The view the library would leave, as a wheel or a pinch does.
const viewTo = (from: number, to: number) =>
  act(() => fakeTimeScale.setVisibleLogicalRange({ from, to }))
const shown = () => fakeTimeScale.view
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
// The next frame, once the library has laid out what changed.
const nextFrame = () =>
  act(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => done())
      })
  )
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

// What a series' primitives write in its pane: each text and its y, in
// bitmap pixels at a pixel ratio of 1.
const texts = (series: InstanceType<typeof FakeSeries>) => {
  const written: Array<{ text: string; y: number }> = []
  const context = new Proxy(
    {
      fillText: (text: string, _x: number, y: number) =>
        written.push({ text, y }),
      measureText: (text: string) => ({ width: text.length * 6 }),
    } as Record<string | symbol, unknown>,
    { get: (target, key) => target[key] ?? (() => undefined) }
  )
  const scope = {
    context,
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
    bitmapSize: { width: 400, height: 300 },
    mediaSize: { width: 400, height: 300 },
  }
  const target = {
    useBitmapCoordinateSpace: (draw: (scope: unknown) => void) => draw(scope),
    useMediaCoordinateSpace: (draw: (scope: unknown) => void) => draw(scope),
  }
  for (const primitive of series.primitives) {
    primitive.updateAllViews?.()
    for (const view of primitive.paneViews?.() ?? [])
      view.renderer()?.draw(target)
  }
  return written
}

// Each Avg line's label as its primitive paints it: its text, where the text
// is written, and the box filled under it just before, in bitmap pixels at
// a pixel ratio of 1 on a 400 × 300 pane.
const avgLabels = (series: InstanceType<typeof FakeSeries>) => {
  const drawn: Array<{
    text: string
    x: number
    y: number
    box: { left: number; top: number; right: number; bottom: number }
  }> = []
  let box = { left: 0, top: 0, right: 0, bottom: 0 }
  const context = new Proxy(
    {
      fillRect: (x: number, y: number, width: number, height: number) => {
        box = { left: x, top: y, right: x + width, bottom: y + height }
      },
      fillText: (text: string, x: number, y: number) => {
        if (text.includes(" avg ")) drawn.push({ text, x, y, box })
      },
      measureText: (text: string) => ({ width: text.length * 6 }),
    } as Record<string | symbol, unknown>,
    { get: (target, key) => target[key] ?? (() => undefined) }
  )
  const scope = {
    context,
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
    bitmapSize: { width: 400, height: 300 },
    mediaSize: { width: 400, height: 300 },
  }
  const target = {
    useBitmapCoordinateSpace: (draw: (scope: unknown) => void) => draw(scope),
    useMediaCoordinateSpace: (draw: (scope: unknown) => void) => draw(scope),
  }
  for (const primitive of series.primitives) {
    primitive.updateAllViews?.()
    for (const view of primitive.paneViews?.() ?? [])
      view.renderer()?.draw(target)
  }
  return drawn
}

// Whether every label is whole: its text inside its own box, in the pane,
// and no box over another's, so no later label paints over an earlier one.
const expectEveryLabelWhole = (drawn: ReturnType<typeof avgLabels>) => {
  // Left-aligned text, 6 px a character.
  const cut = drawn.filter(
    ({ text, x, y, box }) =>
      x < box.left ||
      x + text.length * 6 > box.right ||
      y <= box.top ||
      y >= box.bottom ||
      box.left < 0 ||
      box.right > 400 ||
      box.top < 0 ||
      box.bottom > 300
  )
  expect(cut.map(({ text }) => text)).toStrictEqual([])
  const over = drawn.flatMap((one, at) =>
    drawn
      .slice(at + 1)
      .filter(
        (other) =>
          one.box.right > other.box.left &&
          other.box.right > one.box.left &&
          one.box.bottom > other.box.top &&
          other.box.bottom > one.box.top
      )
      .map((other) => `${other.text} over ${one.text}`)
  )
  expect(over).toStrictEqual([])
}

describe("BrokerInventoryCanvas", () => {
  test("draws the candles on the left price scale, hollow when up, with no candle on the gap day", async () => {
    await mount()
    const series = candleSeries()
    expect(series.pane).toBe(0)
    expect(series.options.priceScaleId).toBe("left")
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

  test("writes its axes' labels in type no smaller than 11.5 px, so they read on a 5120 px screen", async () => {
    await mount()
    const layout = chart().options.layout as { fontSize: number }
    expect(layout.fontSize).toBeGreaterThanOrEqual(11.5)
  })

  test("draws volume along the foot of the chart's one pane, each bar coloured by its candle", async () => {
    await mount()
    const [volume] = ofType("histogram")
    // One pane: no divider to drag, no second pane to resize.
    expect(new Set(chart().series.map(({ pane }) => pane))).toStrictEqual(
      new Set([0])
    )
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

  test("keeps the volume on a scale of its own in about the pane's lowest sixth, below the candles and the lines", async () => {
    await mount()
    const [volume] = ofType("histogram")
    const id = String(volume?.options.priceScaleId)
    expect(["left", "right"]).not.toContain(id)
    type Margins = { top: number; bottom: number }
    const margins = (options: unknown) =>
      (options as { scaleMargins: Margins }).scaleMargins
    const bars = margins(fakeScales.get(id)?.options)
    expect(bars.bottom).toBe(0)
    expect(bars.top).toBeGreaterThanOrEqual(0.8)
    expect(bars.top).toBeLessThanOrEqual(0.86)
    // The candles' price scale and the lines' net scale end above the bars'
    // tallest, which reaches the volume scale's top margin.
    const { leftPriceScale, rightPriceScale } = chart().options
    for (const scale of [leftPriceScale, rightPriceScale])
      expect(1 - margins(scale).bottom).toBeLessThan(bars.top)
    expect(netLines().length).toBeGreaterThan(0)
  })

  test("draws each line on the right net scale in its colour, resolved for the canvas", async () => {
    await mount()
    const lines = netLines()
    expect(lines.map(({ options }) => options.priceScaleId)).toStrictEqual([
      "right",
      "right",
    ])
    expect(lines.map(({ options }) => options.color)).toStrictEqual([
      "#7dbcf5",
      "#ff7987",
    ])
    expect(lines[0]?.data.map(({ value }) => value)).toStrictEqual([
      100, 200, 200, 400,
    ])
  })

  test("the net axis fits zero too, when every line is on one side of it", async () => {
    await mount({ lines: LINES.slice(0, 1) })
    const [line] = netLines()
    const fit = line?.options.autoscaleInfoProvider as
      | ((original: () => unknown) => {
          priceRange: { minValue: number; maxValue: number }
        })
      | undefined
    // What the library would fit to the line alone, +100 to +400.
    const fitted = fit?.(() => ({
      priceRange: { minValue: 100, maxValue: 400 },
    }))
    expect(fitted?.priceRange).toStrictEqual({ minValue: 0, maxValue: 400 })
    const below = fit?.(() => ({
      priceRange: { minValue: -400, maxValue: -100 },
    }))
    expect(below?.priceRange).toStrictEqual({ minValue: -400, maxValue: 0 })
  })

  test("leaves a line's segments into and out of a gap day to the dotted crossing", async () => {
    await mount()
    const [line] = netLines()
    // A point's colour is its segment to the next day's: day 1 → 2 and
    // 2 → 3 touch the gap.
    // The others take the line's own colour, which focus changes.
    expect(line?.data.map(({ color }) => color)).toStrictEqual([
      undefined,
      "transparent",
      "transparent",
      undefined,
    ])
  })

  test("tags each line on the net axis at its last value, pushed apart", async () => {
    await mount()
    const tags = netLines().flatMap((series) =>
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

  describe("under Own range", () => {
    // Each line's tag text and the y it is drawn at.
    const tagsDrawn = () =>
      netLines().flatMap((series) =>
        series.primitives.flatMap((primitive) => {
          primitive.updateAllViews?.()
          return (primitive.priceAxisViews?.() ?? []).map((view) => ({
            text: view.text(),
            y: view.coordinate(),
          }))
        })
      )

    test("stretches each line from its own lowest net to its highest, however small", async () => {
      await mount({ scale: "own" })
      expect(
        netLines().map(({ data }) => data.map(({ value }) => value))
      ).toStrictEqual([
        [0, 1 / 3, 1 / 3, 1],
        [1, 370 / 2_270, 370 / 2_270, 0],
      ])
      // Still one net scale, whose coordinates the tags read.
      expect(
        netLines().map(({ options }) => options.priceScaleId)
      ).toStrictEqual(["right", "right"])
    })

    test("blanks the net axis' labels and draws no zero line, but each tag prints its raw net", async () => {
      await mount({ scale: "own" })
      const [line] = netLines()
      const format = line?.options.priceFormat as
        | { formatter: (value: number) => string }
        | undefined
      expect(format?.formatter(0.5)).toBe("")
      expect(line?.priceLines).toStrictEqual([])
      expect(line?.options.autoscaleInfoProvider).toBeUndefined()
      expect(
        tagsDrawn()
          .map(({ text }) => text)
          .sort()
      ).toStrictEqual(["AK [F] −2.37K", "YP [D] +400"])
    })

    test("draws a tag where its stretched line ends, not at its net", async () => {
      // YP ends at its lowest, +100, and AK at its highest, −100: under
      // Shared YP's tag would sit above AK's.
      const [yp, ak] = LINES
      if (yp === undefined || ak === undefined) throw new Error("no lines")
      await mount({
        scale: "own",
        lines: [
          { ...yp, values: [400, 200, 200, 100] },
          { ...ak, values: [-2_370, -2_000, -2_000, -100] },
        ],
      })
      const tags = tagsDrawn()
      const y = (text: string) =>
        tags.find((tag) => tag.text === text)?.y ?? Number.NaN
      expect(y("AK [F] −100")).toBeLessThan(y("YP [D] +100"))
    })

    test("Shared puts the lines back at their nets, over the zero line", async () => {
      await mount({ scale: "own" })
      act(() => rerender({ scale: "shared" }))
      const [line] = netLines()
      expect(line?.data.map(({ value }) => value)).toStrictEqual([
        100, 200, 200, 400,
      ])
      expect(line?.priceLines).toContainEqual(
        expect.objectContaining({ price: 0 })
      )
      const format = line?.options.priceFormat as
        | { formatter: (value: number) => string }
        | undefined
      expect(format?.formatter(400)).toBe("+400")
    })
  })

  test("a focused line stands out and the others dim; with none focused, or one not plotted, every line is drawn alike", async () => {
    await mount()
    const looks = () =>
      netLines().map(({ options }) => [options.color, options.lineWidth])
    const alike = [
      ["#7dbcf5", 2],
      ["#ff7987", 2],
    ]
    expect(looks()).toStrictEqual(alike)
    act(() => rerender({ focus: BrokerPair.make("AK.F") }))
    expect(looks()).toStrictEqual([
      ["#7dbcf54d", 2],
      ["#ff7987", 3],
    ])
    act(() => rerender({ focus: BrokerPair.make("PD.D") }))
    expect(looks()).toStrictEqual(alike)
    act(() => rerender({}))
    expect(looks()).toStrictEqual(alike)
  })

  test("tags the last close in the colour of its move", async () => {
    await mount()
    const [close] = candleSeries().priceLines
    expect(close?.price).toBe(9_350)
    expect(close?.axisLabelVisible).toBe(true)
  })

  test("draws each Avg line dashed on the candles, in its line's colour, with neither the library's title nor its axis label", async () => {
    await mount({
      avgLines: [
        {
          key: BrokerPair.make("AK.F"),
          side: "buy",
          price: 9_245,
          label: "AK [F] avg buy 9,245",
          compact: "AK [F] B 9,245",
          color: "var(--semantic-down)",
        },
      ],
    })
    // Lightweight Charts 5.2.1 draws a price line's title only beside its
    // axis label, so the line's own label is drawn by one primitive.
    expect(candleSeries().priceLines).toContainEqual(
      expect.objectContaining({
        price: 9_245,
        color: "#ff7987",
        lineStyle: 2,
        axisLabelVisible: false,
        title: "",
      })
    )
  })

  test("labels an Avg line between IDX ticks whole at its own price, as the legend reads it, and with no second number", async () => {
    await mount({
      avgLines: [
        {
          key: BrokerPair.make("AK.F"),
          side: "buy",
          price: 9_012.5,
          label: "AK [F] avg buy 9,013",
          compact: "AK [F] B 9,013",
          color: "var(--semantic-down)",
        },
      ],
    })
    expect(texts(candleSeries())).toContainEqual({
      text: "AK [F] avg buy 9,013",
      y: (10_000 - 9_012.5) / 5,
    })
    const axisTags = candleSeries().primitives.flatMap((primitive) => {
      primitive.updateAllViews?.()
      return (primitive.priceAxisViews?.() ?? []).map((view) => view.text())
    })
    // The price axis' own ticks aside, nothing reads the Avg price again.
    expect(axisTags).not.toContain("9,013")
  })

  test("labels a broker's Avg buy and Avg sell at one price both whole, neither over the other", async () => {
    const at = (side: "buy" | "sell") => ({
      key: BrokerPair.make("AK.F"),
      side,
      price: 9_245,
      label: `AK [F] avg ${side} 9,245`,
      compact: `AK [F] ${side === "buy" ? "B" : "S"} 9,245`,
      color: "var(--semantic-down)",
    })
    await mount({ avgLines: [at("buy"), at("sell")] })
    const drawn = avgLabels(candleSeries())
    expect(drawn.map(({ text }) => text).sort()).toStrictEqual([
      "AK [F] avg buy 9,245",
      "AK [F] avg sell 9,245",
    ])
    expectEveryLabelWhole(drawn)
    // Against the price axis, on the pane's left edge.
    expect(Math.min(...drawn.map(({ box }) => box.left))).toBe(0)
  })

  test("with Avg lines for every plotted line, more than the pane holds in one stack, labels each whole", async () => {
    // 20 labels within 20 px of one another: 17 px each, a 300 px pane holds
    // 17 in a stack.
    const avgLines = Array.from({ length: 20 }, (_, at) => ({
      key: BrokerPair.make(`B${String.fromCodePoint(65 + at)}.D`),
      side: "buy" as const,
      price: 9_000 + at * 5,
      label: `B${String.fromCodePoint(65 + at)} [D] avg buy ${9_000 + at * 5}`,
      compact: `B${String.fromCodePoint(65 + at)} [D] B ${9_000 + at * 5}`,
      color: "var(--semantic-info)",
    }))
    await mount({ avgLines })
    const drawn = avgLabels(candleSeries())
    expect(drawn).toHaveLength(20)
    expectEveryLabelWhole(drawn)
  })

  test("the pointer on a line's tag on the net axis focuses that line, and off it unfocuses", async () => {
    netAxis.width = 60
    const onFocus = vi.fn<(key: LineKey | undefined) => void>()
    await mount({ onFocus })
    const tags = netLines().flatMap((series) =>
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
    fire("pointermove", 430, ak.y)
    expect(onFocus).toHaveBeenLastCalledWith("AK.F")
    // Into the plot, off the axis.
    fire("pointermove", 200, ak.y)
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    fire("pointermove", 430, ak.y)
    act(() => {
      host().dispatchEvent(new PointerEvent("pointerleave"))
    })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    expect(onFocus).toHaveBeenCalledTimes(4)
  })

  // Lightweight Charts 5.2.1 draws a primitive's tag on a price axis 12 px
  // type, 2.5/12 of it padding and 2/12 more above and below (:312, :3285),
  // 21 px, rounded to device pixels with the parity of its 1 px tick
  // (:874-877): 21 px at a pixel ratio of 1 and at 2.
  test.each([
    [1, 21],
    [2, 21],
  ])(
    "at a pixel ratio of %i, tags lines that end close together on the net axis %i px apart, as tall as the library draws them, each whole in the pane, and the pointer anywhere on one focuses its line",
    async (ratio, height) => {
      Object.defineProperty(window, "devicePixelRatio", {
        value: ratio,
        configurable: true,
      })
      netAxis.width = 60
      const onFocus = vi.fn<(key: LineKey | undefined) => void>()
      // YP and AK end on one net, y 200; BK at the pane's top, y 0.
      const [yp, ak] = LINES
      if (yp === undefined || ak === undefined) throw new Error("no lines")
      const lines = [
        { ...yp, values: [9_000, 9_000, 9_000, 9_000] },
        { ...ak, values: [9_000, 9_000, 9_000, 9_000] },
        {
          ...yp,
          key: BrokerPair.make("BK.D"),
          broker: BrokerCode.make("BK"),
          color: "var(--semantic-warning)",
          values: [10_000, 10_000, 10_000, 10_000],
        },
      ]
      await mount({ lines, onFocus })
      const tags = netLines()
        .flatMap((series) =>
          series.primitives.flatMap((primitive) => {
            primitive.updateAllViews?.()
            return (primitive.priceAxisViews?.() ?? []).map((view) => ({
              text: view.text(),
              y: view.coordinate(),
            }))
          })
        )
        .sort((a, b) => a.y - b.y)
      expect(tags).toHaveLength(3)
      const apart = tags.slice(1).map(({ y }, at) => y - (tags[at]?.y ?? 0))
      for (const gap of apart) expect(gap).toBeGreaterThanOrEqual(height)
      expect(tags[0]?.y).toBeGreaterThanOrEqual(height / 2)
      expect(tags.at(-1)?.y).toBeLessThanOrEqual(300 - height / 2)
      // Half a pixel in from each tag's top and bottom edge.
      for (const { text, y } of tags) {
        const key = lines.find(({ broker }) => text.startsWith(broker))?.key
        for (const edge of [-1, 1]) {
          fire("pointermove", 430, y + edge * (height / 2 - 0.5))
          expect(onFocus).toHaveBeenLastCalledWith(key)
        }
      }
    }
  )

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
    // Below the pane, on the time axis: no price.
    fire("pointermove", dayX(3), TIME_AXIS)
    expect(onPrice).toHaveBeenLastCalledWith(undefined)
    leave()
    expect(onHover).toHaveBeenLastCalledWith(undefined)
    expect(onPrice).toHaveBeenLastCalledWith(undefined)
  })

  test("a view that moves under a still pointer reads the day now under it, a pinned day staying pinned; with the pointer gone, it reads none", async () => {
    const onHover = vi.fn<(day: number | undefined) => void>()
    const onPrice = vi.fn<(price: string | undefined) => void>()
    const onPin = vi.fn<(day: number) => void>()
    await mount({ onHover, onPrice, onPin, marked: 0, pinned: true })
    // Day 1's middle, with all 4 days in view.
    fire("pointermove", 150, 100)
    expect(onHover).toHaveBeenLastCalledWith(1)
    // A wheel: days 2 and 3 in view, 200 px each, so x 150 is on day 2.
    viewTo(2, 3)
    await nextFrame()
    expect(onHover).toHaveBeenLastCalledWith(2)
    expect(onPrice).toHaveBeenLastCalledWith("9,500")
    expect(onPin).not.toHaveBeenCalled()
    leave()
    viewTo(0, 3)
    await nextFrame()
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

  test("a click on a candle's body opens its day in Market Ocean, pinning nothing", async () => {
    const onPin = vi.fn<(day: number) => void>()
    await mount({ onPin })
    // Nov 13's body runs from 9,150 to 9,350: y 130 to 170.
    fire("pointerdown", dayX(3), 150)
    fire("pointerup", dayX(3), 150)
    expect(onPin).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      to: "/market-ocean",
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

  test("over the volume along the chart's foot, the pointer hovers, pins and selects days as over the candles", async () => {
    const onHover = vi.fn<(day: number | undefined) => void>()
    const onPin = vi.fn<(day: number) => void>()
    const onSelect = vi.fn<(span: DaySpan) => void>()
    await mount({ onHover, onPin, onSelect })
    // The pane's foot, 330 of its 360 px, where the bars stand.
    const FOOT = 330
    fire("pointermove", dayX(2), FOOT)
    expect(onHover).toHaveBeenLastCalledWith(2)
    fire("pointerdown", dayX(1), FOOT)
    fire("pointerup", dayX(1), FOOT)
    expect(onPin).toHaveBeenCalledExactlyOnceWith(1)
    fire("pointerdown", dayX(0), FOOT)
    fire("pointermove", dayX(2), FOOT)
    fire("pointerup", dayX(2), FOOT)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith([0, 2])
    expect(navigate).not.toHaveBeenCalled()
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
          compact: "YP [D] B 9,000",
          color: "var(--semantic-info)",
        },
      ],
    })
    act(() => root.unmount())
    expect(chart().removed).toBe(true)
    root = createRoot(container)
  })

  test("paints the candles above every line, hovered or not, and still after other lines replace them", async () => {
    await mount()
    const below = (hovered?: InstanceType<typeof FakeSeries>) => {
      const order = painted(hovered)
      const candles = order.indexOf(candleSeries())
      return netLines().filter((line) => order.indexOf(line) > candles).length
    }
    expect(netLines()).toHaveLength(2)
    expect(below()).toBe(0)
    for (const line of netLines()) expect(below(line)).toBe(0)
    act(() => rerender({ lines: [...LINES].reverse() }))
    expect(netLines()).toHaveLength(2)
    expect(below()).toBe(0)
    for (const line of netLines()) expect(below(line)).toBe(0)
  })

  describe("zoom and pan", () => {
    test("the wheel zooms in time and a horizontal wheel pans; a drag on the plot is the chart's own, a drag on an axis stretches it", async () => {
      await mount()
      const { options } = chart()
      expect(options.handleScale).toStrictEqual({
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: false, price: true },
        axisDoubleClickReset: { time: false, price: true },
      })
      expect(options.handleScroll).toStrictEqual({
        mouseWheel: true,
        pressedMouseMove: false,
        horzTouchDrag: false,
        vertTouchDrag: false,
      })
      expect(options.timeScale).toMatchObject({
        lockVisibleTimeRangeOnResize: true,
      })
    })

    test("reports the days in view, and holds a view inside the Range", async () => {
      const onView = vi.fn<(span: DaySpan) => void>()
      await mount({ onView })
      expect(onView).toHaveBeenLastCalledWith([0, 3])
      viewTo(2, 4)
      expect(shown()).toStrictEqual({ from: 1, to: 3 })
      expect(onView).toHaveBeenLastCalledWith([1, 3])
    })

    test("reports every day whose middle a view with fractional bounds shows, and tags the lines at the last", async () => {
      const onView = vi.fn<(span: DaySpan) => void>()
      await mount({ onView })
      // Day 1's middle sits 18 px in from the left edge, day 3's 18 px in
      // from the right.
      viewTo(1.4, 2.6)
      expect(onView).toHaveBeenLastCalledWith([1, 3])
      const tags = netLines().flatMap((series) =>
        series.primitives.flatMap((primitive) => {
          primitive.updateAllViews?.()
          return (primitive.priceAxisViews?.() ?? []).map((view) => view.text())
        })
      )
      expect(tags).toContain("YP [D] +400")
    })

    // Lightweight Charts 5.2.1's widest bar spacing is half the scale unless
    // `maxBarSpacing` says otherwise (:6562), so a fit of one day alone
    // leaves the view a day before it, { from: −1, to: 0 }.
    test.each([1, 2])(
      "a Range of %i day(s) fills the plot, reports its days, and hovers its first from the plot's left edge",
      async (count) => {
        fakeTimeScale.days = count
        const onView = vi.fn<(span: DaySpan) => void>()
        const onHover = vi.fn<(day: number | undefined) => void>()
        const days = DAYS.slice(0, count)
        const first = (values: ReadonlyArray<number>) => values.slice(0, count)
        const candles: CandleColumns = {
          day: first(CANDLES.day),
          open: first(CANDLES.open),
          high: first(CANDLES.high),
          low: first(CANDLES.low),
          close: first(CANDLES.close),
          volume: first(CANDLES.volume),
          value: first(CANDLES.value),
          trades: first(CANDLES.trades),
        }
        const nov10 = WibDate.make("2026-11-10")
        await mount({
          days,
          range: [nov10, days.at(-1) ?? nov10],
          candles,
          lines: LINES.map((line) => ({
            ...line,
            values: line.values.slice(0, count),
          })),
          onView,
          onHover,
        })
        expect(shown()).toStrictEqual({ from: 0, to: count - 1 })
        expect(onView).toHaveBeenLastCalledWith([0, count - 1])
        fire("pointermove", 5, 100)
        expect(onHover).toHaveBeenLastCalledWith(0)
      }
    )

    test("with no lines plotted, shows, reports and hovers the Range's last days though they have no candle", async () => {
      const onView = vi.fn<(span: DaySpan) => void>()
      const onHover = vi.fn<(day: number | undefined) => void>()
      // Candles on Nov 10 and 11 only: Nov 12 and 13 are whitespace.
      const early: CandleColumns = {
        day: [0, 1],
        open: [9_000, 9_100],
        high: [9_150, 9_200],
        low: [8_950, 9_050],
        close: [9_100, 9_050],
        volume: [1_000, 400],
        value: [0, 0],
        trades: [0, 0],
      }
      await mount({ lines: [], candles: early, onView, onHover })
      expect(shown()).toStrictEqual({ from: 0, to: 3 })
      expect(onView).toHaveBeenLastCalledWith([0, 3])
      fire("pointermove", dayX(3), 100)
      expect(onHover).toHaveBeenLastCalledWith(3)
      viewTo(2, 3)
      expect(shown()).toStrictEqual({ from: 2, to: 3 })
      expect(onView).toHaveBeenLastCalledWith([2, 3])
    })

    test("with no candle and no line at all, still hovers each of the Range's days", async () => {
      const onHover = vi.fn<(day: number | undefined) => void>()
      const none: CandleColumns = {
        day: [],
        open: [],
        high: [],
        low: [],
        close: [],
        volume: [],
        value: [],
        trades: [],
      }
      await mount({ lines: [], candles: none, onHover })
      fire("pointermove", dayX(2), 100)
      expect(onHover).toHaveBeenLastCalledWith(2)
    })

    test("a drag on the time axis pans, up to the Range's edge, and pins and selects nothing", async () => {
      const onPin = vi.fn<(day: number) => void>()
      const onSelect = vi.fn<(span: DaySpan) => void>()
      await mount({ onPin, onSelect })
      // 2 days in view, 200 px a day.
      viewTo(1, 2)
      fire("pointerdown", 200, TIME_AXIS)
      fire("pointermove", 100, TIME_AXIS)
      expect(shown()).toStrictEqual({ from: 1.5, to: 2.5 })
      fire("pointermove", -100, TIME_AXIS)
      expect(shown()).toStrictEqual({ from: 2, to: 3 })
      fire("pointermove", 500, TIME_AXIS)
      expect(shown()).toStrictEqual({ from: 0, to: 1 })
      fire("pointerup", 500, TIME_AXIS)
      expect(onPin).not.toHaveBeenCalled()
      expect(onSelect).not.toHaveBeenCalled()
    })

    test("a double click on the time axis fits the whole Range", async () => {
      const onView = vi.fn<(span: DaySpan) => void>()
      await mount({ onView })
      viewTo(1, 2)
      act(() => {
        host().dispatchEvent(
          new MouseEvent("dblclick", {
            bubbles: true,
            clientX: 200,
            clientY: TIME_AXIS,
          })
        )
      })
      expect(shown()).toStrictEqual({ from: 0, to: 3 })
      expect(onView).toHaveBeenLastCalledWith([0, 3])
    })

    test("on touch, one finger selects, and two pan by their middle, ending the selection", async () => {
      const onSelect = vi.fn<(span: DaySpan) => void>()
      const onPin = vi.fn<(day: number) => void>()
      await mount({ onSelect, onPin })
      touch("pointerdown", 1, dayX(0))
      touch("pointermove", 1, dayX(2))
      touch("pointerup", 1, dayX(2))
      expect(onSelect).toHaveBeenCalledExactlyOnceWith([0, 2])
      // 2 days in view, 200 px a day: their middle moving 50 px pans a
      // quarter day.
      viewTo(0, 1)
      touch("pointerdown", 1, 100)
      touch("pointerdown", 2, 200)
      touch("pointermove", 1, 0)
      expect(shown()).toStrictEqual({ from: 0.25, to: 1.25 })
      touch("pointermove", 2, 100)
      expect(shown()).toStrictEqual({ from: 0.5, to: 1.5 })
      touch("pointerup", 1, 0)
      touch("pointerup", 2, 100)
      expect(onSelect).toHaveBeenCalledOnce()
      expect(onPin).not.toHaveBeenCalled()
    })

    test("a second finger pans from where the first has moved to, not where it landed", async () => {
      await mount()
      viewTo(0, 1)
      touch("pointerdown", 1, 100)
      touch("pointermove", 1, 150)
      touch("pointerdown", 2, 300)
      // The middle moves from 225 to 175: 50 px, a quarter day at 200 px a
      // day.
      touch("pointermove", 1, 50)
      expect(shown()).toStrictEqual({ from: 0.25, to: 1.25 })
    })

    test("a resize keeps the days in view", async () => {
      await mount()
      viewTo(1, 2)
      fakeTimeScale.size = 200
      // What the library would leave at the new width, its bar spacing
      // kept.
      viewTo(1, 1.5)
      expect(shown()).toStrictEqual({ from: 1, to: 2 })
    })

    test("other lines keep the days in view and refit the net axis alone", async () => {
      await mount()
      viewTo(1, 2)
      for (const scale of fakeScales.values()) scale.autoScale = false
      act(() => rerender({ lines: LINES.slice(0, 1) }))
      expect(shown()).toStrictEqual({ from: 1, to: 2 })
      expect(fakeScales.get("right")?.autoScale).toBe(true)
      expect(fakeScales.get("left")?.autoScale).toBe(false)
    })

    test("another Range fits the whole of it, both price axes too, even when it holds the same days", async () => {
      await mount()
      viewTo(1, 2)
      for (const scale of fakeScales.values()) scale.autoScale = false
      // 6M after 1Y, on a stock with only these days recorded.
      act(() =>
        rerender({
          range: [WibDate.make("2026-06-01"), WibDate.make("2026-11-13")],
        })
      )
      expect(shown()).toStrictEqual({ from: 0, to: 3 })
      expect(fakeScales.get("left")?.autoScale).toBe(true)
      expect(fakeScales.get("right")?.autoScale).toBe(true)
    })

    test("sizes the net axis to the tags at the last day in view", async () => {
      await mount()
      const widths = () =>
        chart().applied.flatMap(({ rightPriceScale }) => {
          const width = (
            rightPriceScale as { minimumWidth?: number } | undefined
          )?.minimumWidth
          return width === undefined ? [] : [width]
        })
      const whole = widths().at(-1) ?? 0
      // Day 1's tags, `YP [D] +200` and `AK [F] −2K`, are narrower than
      // `AK [F] −2.37K`.
      viewTo(0, 1)
      expect(widths().at(-1)).toBeLessThan(whole)
    })
  })
})
