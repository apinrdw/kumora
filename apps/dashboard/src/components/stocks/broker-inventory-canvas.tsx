// The Broker inventory chart on Lightweight Charts (spec apinrdw/kumora#938):
// one pane holds the lines on a right net scale (under Own range each line
// is stretched by its own low and high, and the net scale's labels are
// blank), the candles, hollow when up, on the left price scale, and the
// volume along its foot on a scale of its own (#1067). Gap days stay on the
// time axis, so a day's logical index is its axis index and a gap is a
// band. The pointer reads days off the time scale: hovering one, a click on
// empty space pinning it, a drag selecting days, a click on a candle's body
// opening that day in Market Ocean. The wheel zooms in time, a
// horizontal wheel or a drag on the time axis pans, within the Range, and a
// drag on a price axis stretches it (#941). Loaded only in the browser, by
// `broker-inventory-chart.tsx`.
import type { StockCode, WibDate } from "@workspace/relay"
import { useNavigate } from "@tanstack/react-router"
import { Effect } from "effect"
import {
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type AutoscaleInfoProvider,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type LogicalRange,
  type SeriesType,
  type Time,
} from "lightweight-charts"
import { type RefObject, useEffect, useRef, useState } from "react"

import type {
  InventoryLine,
  ShownAvgLine,
} from "@/components/stocks/broker-inventory-chart"
import {
  makeDayBands,
  makeDayMarker,
  makeExDateRules,
  makeGapCrossings,
  makeAvgLabels,
  makeLineTags,
} from "@/components/stocks/inventory-primitives"
import {
  type DayGeometry,
  useDayPointer,
} from "@/components/stocks/inventory-pointer"
import { idxPriceAxis } from "@/components/market-live/price-axis"
import {
  type DaySpan,
  exDateMarks,
  gapRuns,
  lastClose,
  type LineKey,
  plottedValues,
} from "@/lib/broker-inventory"
import type { Scale } from "@/lib/inventory-view"
import { type View, clampView, daysInView, showsAll } from "@/lib/days-in-view"
import { shortDay } from "@/lib/format"
import { AXIS_FONT_SIZE, lineTag, signedNet } from "@/lib/line-tags"
import { priceLabel } from "@/lib/price-axis"
import type {
  BrokerInventoryRead,
  CandleColumns,
} from "@/server/broker-totals/inventory"

// The volume's share of the pane's height, along its foot, and the gap
// between its tallest bar and the candles' and lines' lowest.
const VOLUME = 1 / 6
const VOLUME_GAP = 0.03
// The candles' and the lines' margins, which keep them above the volume.
const PLOT_MARGINS = { top: 0.06, bottom: VOLUME + VOLUME_GAP }
// A candle's body takes clicks this far either side of its day, as a share
// of the day's column, and at least this many px above and below it.
const BODY = 0.4
const BODY_SLOP = 2

// The theme tokens the chart draws with, read once: the canvas takes
// colours, not CSS variables.
const readPalette = Effect.sync(() => {
  const css = getComputedStyle(document.documentElement)
  const token = (name: string) => css.getPropertyValue(name).trim()
  return {
    token,
    up: token("--semantic-up"),
    down: token("--semantic-down"),
    warning: token("--semantic-warning"),
    primary: token("--accent-primary"),
    muted: token("--text-muted"),
    text: token("--text-primary"),
    grid: token("--chart-grid"),
    border: token("--border-subtle"),
    canvas: token("--bg-canvas"),
    elevated: token("--bg-elevated"),
  }
})
type Palette = Effect.Success<typeof readPalette>

// A line's colour is a CSS variable, `var(--investor-sc)`: its value.
const resolveColor = ({ token }: Palette, color: string) =>
  Effect.sync(() => {
    const name = /^var\((--[\w-]+)\)$/.exec(color.trim())?.[1]
    return name === undefined ? color : token(name) || color
  })

// A #rrggbb token at `share` opacity (0–1).
const withAlpha = (color: string, share: number) =>
  Effect.succeed(
    `${color}${Math.round(share * 255)
      .toString(16)
      .padStart(2, "0")}`
  )

// A day on the time axis: Lightweight Charts takes `YYYY-MM-DD` as a business
// day, and hands it back as one.
const dayOf = (time: Time) =>
  Effect.sync(() =>
    typeof time === "string"
      ? time
      : typeof time === "number"
        ? new Date(time * 1000).toISOString().slice(0, 10)
        : `${time.year}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`
  )

const dayLabel = (time: Time) =>
  Effect.runSync(Effect.flatMap(dayOf(time), (day) => shortDay(day as WibDate)))

/** −1.2K, +350 */
const netLabel = (net: number) => Effect.runSync(signedNet(net))
// Under Own range the net axis' labels: a stretched line's value is no net.
// Decision: Own range keeps the lines on the right scale, its labels blank
// (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
const blank = () => ""

// A tag's padding and the axis' tick and border beside its text, in px.
const TAG_PADDING = 22
// The axis type in the library's default family.
const AXIS_FONT = `${AXIS_FONT_SIZE}px -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif`

// `text`'s width in the axis' type.
let measure: CanvasRenderingContext2D | null | undefined
const textWidth = (text: string) =>
  Effect.sync(() => {
    measure ??= document.createElement("canvas").getContext("2d")
    if (measure === null) return text.length * 7
    measure.font = AXIS_FONT
    return measure.measureText(text).width
  })

// A flat price range opens to 1% either side of its middle, so the axis
// never repeats a label; the library's margins pad any other.
const flatPad: AutoscaleInfoProvider = (original) => {
  const info = original()
  if (info?.priceRange == null) return info
  const { minValue, maxValue } = info.priceRange
  const middle = (minValue + maxValue) / 2
  if (maxValue - minValue >= middle * 0.02) return info
  return {
    ...info,
    priceRange: { minValue: middle * 0.99, maxValue: middle * 1.01 },
  }
}

// The net axis fits zero as well as the lines, so a plot whose lines are all
// on one side of it keeps its zero line in view.
const withZero: AutoscaleInfoProvider = (original) => {
  const info = original()
  if (info?.priceRange == null) return info
  const { minValue, maxValue } = info.priceRange
  return {
    ...info,
    priceRange: {
      minValue: Math.min(0, minValue),
      maxValue: Math.max(0, maxValue),
    },
  }
}

interface Drawing {
  readonly chart: IChartApi
  readonly candles: ISeriesApi<"Candlestick", Time>
  readonly volume: ISeriesApi<"Histogram", Time>
  // A hidden series with a value on every axis day, on a scale of its own.
  readonly timeline: ISeriesApi<"Line", Time>
  readonly bands: Effect.Success<ReturnType<typeof makeDayBands>>
  readonly marker: Effect.Success<ReturnType<typeof makeDayMarker>>
  readonly exDates: Effect.Success<ReturnType<typeof makeExDateRules>>
  readonly palette: Palette
  // Puts the price axis on the IDX ticks of a price.
  readonly priceAxis: { readonly setPrice: (latest: number) => void }
  // Removes the chart. Unmounting runs it before the other hooks' cleanups,
  // which then find `removed` and leave the gone chart alone: its series
  // assert once it is removed.
  readonly remove: () => void
  readonly removed: () => boolean
}

const draw = Effect.fnUntraced(function* (element: HTMLElement) {
  const colors = yield* readPalette
  const chart = createChart(element, {
    autoSize: true,
    layout: {
      background: { color: "transparent" },
      textColor: colors.muted,
      fontSize: AXIS_FONT_SIZE,
      // Decision: the logo is hidden only where ChartCredit is shown
      // (apps/dashboard/docs/adr/0175-a-chart-hides-the-library-logo-only-under-chartcredit.md)
      attributionLogo: false,
    },
    // The candles stay above the lines, as the SVG chart drew them: the
    // library would raise a hovered line over them.
    hoveredSeriesOnTop: false,
    grid: {
      vertLines: { visible: false },
      horzLines: { visible: false },
    },
    // The price axis is on the left, the lines' net axis and its tags on
    // the right, by the lines' latest values.
    leftPriceScale: {
      visible: true,
      borderColor: colors.border,
      scaleMargins: PLOT_MARGINS,
    },
    rightPriceScale: {
      borderColor: colors.border,
      alignLabels: false,
      scaleMargins: PLOT_MARGINS,
    },
    timeScale: {
      borderColor: colors.border,
      rightOffset: 0,
      fixLeftEdge: true,
      fixRightEdge: true,
      // A resize keeps the days in view.
      lockVisibleTimeRangeOnResize: true,
      tickMarkFormatter: dayLabel,
    },
    // The marked day's crosshair is `DayMarker`'s: the library draws only
    // the pointer's price.
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { visible: false, labelVisible: false },
      horzLine: {
        color: colors.muted,
        style: LineStyle.Dashed,
        labelBackgroundColor: colors.elevated,
      },
    },
    localization: { locale: "en-US", timeFormatter: dayLabel },
    // The wheel zooms in time and a horizontal wheel pans. A pressed drag
    // and a finger's are the pointer's; a vertical swipe scrolls the page.
    // A drag on the time axis pans, and a double click on it fits the
    // Range: both are the pointer's too.
    // Decision: a drag on the plot selects days, never pans; the wheel zooms
    // (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: false,
      horzTouchDrag: false,
      vertTouchDrag: false,
    },
    handleScale: {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: { time: false, price: true },
      axisDoubleClickReset: { time: false, price: true },
    },
  })
  const candles = chart.addSeries(CandlestickSeries, {
    priceScaleId: "left",
    upColor: "transparent",
    downColor: colors.down,
    borderUpColor: colors.up,
    borderDownColor: colors.down,
    wickUpColor: colors.up,
    wickDownColor: colors.down,
    borderVisible: true,
    lastValueVisible: false,
    priceLineVisible: false,
    autoscaleInfoProvider: flatPad,
  })
  // The volume's own scale carries no labels: the bars only show the days'
  // sizes against one another.
  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: "volume",
    priceFormat: { type: "volume" },
    lastValueVisible: false,
    priceLineVisible: false,
  })
  volume.priceScale().applyOptions({
    scaleMargins: { top: 1 - VOLUME, bottom: 0 },
  })
  // Lightweight Charts 5.2.1 holds a fixed right edge at the last day any
  // series has a value on: a whitespace day counts for none. With no line
  // plotted and no candle on the Range's last days, they would stay out of
  // view, and the pointer could not reach them. This series ends on the
  // Range's last day whatever the others hold, and draws nothing.
  const timeline = chart.addSeries(LineSeries, {
    visible: false,
    priceScaleId: "timeline",
    lastValueVisible: false,
    priceLineVisible: false,
    crosshairMarkerVisible: false,
  })
  const bandColors = {
    gap: yield* withAlpha(colors.warning, 0.15),
    gapEdge: yield* withAlpha(colors.warning, 0.5),
    gapText: colors.warning,
    selection: yield* withAlpha(colors.primary, 0.1),
    selectionEdge: yield* withAlpha(colors.primary, 0.4),
  }
  const markerColors = {
    pinned: colors.primary,
    hover: colors.muted,
    tag: colors.elevated,
    tagText: colors.text,
  }
  const bands = yield* makeDayBands(bandColors)
  const marker = yield* makeDayMarker(markerColors)
  const exDates = yield* makeExDateRules({
    rule: colors.muted,
    tag: colors.elevated,
    tagText: colors.text,
  })
  candles.attachPrimitive(bands)
  candles.attachPrimitive(exDates)
  candles.attachPrimitive(marker)
  // The price axis labels IDX ticks and draws the grid at them, as Market
  // Live's do.
  const priceAxis = yield* idxPriceAxis(candles, {
    text: colors.muted,
    grid: colors.grid,
  })
  let removed = false
  return {
    chart,
    candles,
    volume,
    timeline,
    bands,
    marker,
    exDates,
    palette: colors,
    priceAxis,
    remove: () => {
      removed = true
      chart.remove()
    },
    removed: () => removed,
  } satisfies Drawing
})

// The candles and volume, a whitespace point on each gap day, and a point
// on every day for the timeline.
function useCandles(
  drawing: Drawing | undefined,
  days: ReadonlyArray<WibDate>,
  candles: CandleColumns
) {
  useEffect(() => {
    if (drawing === undefined) return
    const { up, down } = drawing.palette
    const [upVolume, downVolume] = Effect.runSync(
      Effect.all([withAlpha(up, 0.55), withAlpha(down, 0.55)])
    )
    const at = new Map(candles.day.map((day, k) => [day, k]))
    const rising = (k: number) =>
      (candles.close[k] ?? 0) >= (candles.open[k] ?? 0)
    drawing.candles.setData(
      days.map((time, day) => {
        const k = at.get(day)
        return k === undefined
          ? { time }
          : {
              time,
              open: candles.open[k] ?? 0,
              high: candles.high[k] ?? 0,
              low: candles.low[k] ?? 0,
              close: candles.close[k] ?? 0,
            }
      })
    )
    drawing.timeline.setData(days.map((time) => ({ time, value: 0 })))
    drawing.volume.setData(
      days.map((time, day) => {
        const k = at.get(day)
        return k === undefined
          ? { time }
          : {
              time,
              value: candles.volume[k] ?? 0,
              color: rising(k) ? upVolume : downVolume,
            }
      })
    )
    const last = Effect.runSync(lastClose(candles))
    const line =
      last &&
      drawing.candles.createPriceLine({
        price: last.close,
        color: last.rising ? up : down,
        lineStyle: LineStyle.Dotted,
        lineWidth: 1,
        axisLabelVisible: true,
        title: "",
      })
    drawing.priceAxis.setPrice(Math.max(0, ...candles.high))
    return () => {
      if (line && !drawing.removed()) drawing.candles.removePriceLine(line)
    }
  }, [drawing, days, candles])
}

// The gap days' bands and the selection's or drag's.
function useBands(
  drawing: Drawing | undefined,
  built: ReadonlyArray<boolean>,
  shaded: DaySpan | undefined
) {
  useEffect(() => {
    const gaps = Effect.runSync(gapRuns(built))
    drawing?.bands.set(gaps, shaded)
  }, [drawing, built, shaded])
}

// Each ex-date's tagged rule.
function useExDates(
  drawing: Drawing | undefined,
  days: ReadonlyArray<WibDate>,
  exDates: BrokerInventoryRead["exDates"]
) {
  useEffect(() => {
    drawing?.exDates.set(Effect.runSync(exDateMarks(days, exDates)))
  }, [drawing, days, exDates])
}

// The marked day's crosshair and date tag.
function useMarker(
  drawing: Drawing | undefined,
  days: ReadonlyArray<WibDate>,
  marked: number | undefined,
  pinned: boolean
) {
  useEffect(() => {
    const day = marked === undefined ? undefined : days[marked]
    const label = day === undefined ? "" : Effect.runSync(shortDay(day))
    drawing?.marker.set(day === undefined ? undefined : marked, pinned, label)
  }, [drawing, days, marked, pinned])
}

// One line series per plotted line on the right net scale, a point a day,
// under Shared at its net, over a zero line, and under Own range stretched
// by its own low and high, the axis' labels blank: no one net reads off it.
// The tags print the raw nets either way. A point's colour is its segment to the next day's: a segment that touches
// a gap day is transparent, and `GapCrossings` dots it.
function useLines(
  drawing: Drawing | undefined,
  days: ReadonlyArray<WibDate>,
  built: ReadonlyArray<boolean>,
  lines: ReadonlyArray<InventoryLine>,
  scale: Scale
) {
  // The lines' tags, for the pointer to find one on the axis.
  const tags = useRef<LineTagsOf>(undefined)
  // The series drawn, for the focus to restyle.
  const lineSeries = useRef<ReadonlyArray<DrawnLine>>([])
  useEffect(() => {
    if (drawing === undefined) return
    const { chart, palette: colors } = drawing
    const timeScale = chart.timeScale()
    // Other lines keep the days in view and refit the net axis.
    chart.priceScale("right").setAutoScale(true)
    // Wide enough for the widest tag at the last day in view: the library
    // measures its labels only when it lays the axis out again.
    let width = -1
    const fitAxis = () => {
      const range = timeScale.getVisibleLogicalRange()
      const last =
        range === null
          ? days.length - 1
          : Effect.runSync(daysInView(range, days.length))[1]
      const widest = Math.max(
        0,
        ...lines.map((line) =>
          Effect.runSync(
            Effect.flatMap(lineTag(line, line.values[last] ?? 0), textWidth)
          )
        )
      )
      const next = Math.ceil(widest) + TAG_PADDING
      if (next === width) return
      width = next
      chart.applyOptions({
        rightPriceScale: { visible: lines.length > 0, minimumWidth: next },
      })
    }
    fitAxis()
    timeScale.subscribeVisibleLogicalRangeChange(fitAxis)
    const added: Array<ISeriesApi<SeriesType, Time>> = []
    const shared = scale === "shared"
    const drawn: Array<DrawnLine> = []
    const tagged = lines.map((line) => {
      const color = Effect.runSync(resolveColor(colors, line.color))
      const plotted = Effect.runSync(plottedValues(line.values, scale))
      const series = chart.addSeries(LineSeries, {
        color,
        lineWidth: 2,
        priceScaleId: "right",
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: shared
          ? { type: "custom", minMove: 1, formatter: netLabel }
          : { type: "custom", minMove: 1e-9, formatter: blank },
        ...(shared && { autoscaleInfoProvider: withZero }),
      })
      series.setData(
        days.map((time, day) => ({
          time,
          value: plotted[day] ?? 0,
          ...(day === days.length - 1 || (built[day] && built[day + 1])
            ? {}
            : { color: "transparent" }),
        }))
      )
      series.attachPrimitive(
        Effect.runSync(makeGapCrossings(built, plotted, color))
      )
      added.push(series)
      drawn.push({ key: line.key, series, color })
      return {
        key: line.key,
        tag: (net: number) => Effect.runSync(lineTag(line, net)),
        values: line.values,
        plotted,
        color,
      }
    })
    // The library paints a pane's series in the order they were added: the
    // candles move back above the lines just added. It clamps the order to
    // the pane's last place.
    drawing.candles.setSeriesOrder(Number.MAX_SAFE_INTEGER)
    const [first] = added
    if (shared)
      first?.createPriceLine({
        price: 0,
        color: Effect.runSync(withAlpha(colors.muted, 0.6)),
        lineStyle: LineStyle.Solid,
        lineWidth: 1,
        axisLabelVisible: false,
        title: "",
      })
    tags.current = Effect.runSync(makeLineTags(tagged, colors.canvas))
    first?.attachPrimitive(tags.current)
    lineSeries.current = drawn
    return () => {
      tags.current = undefined
      lineSeries.current = []
      timeScale.unsubscribeVisibleLogicalRangeChange(fitAxis)
      if (drawing.removed()) return
      for (const series of added) chart.removeSeries(series)
    }
  }, [drawing, days, built, lines, scale])
  return { tags, lineSeries }
}

type LineTagsOf = Effect.Success<ReturnType<typeof makeLineTags>>

// A plotted line's series and its colour, resolved for the canvas.
interface DrawnLine {
  readonly key: LineKey
  readonly series: ISeriesApi<"Line", Time>
  readonly color: string
}

// The focused broker's line stands out, wider, and the others dim. A focus
// with no line plotted, or none, draws every line alike. It runs after
// `useLines` draws `plotted`.
function useLineFocus(
  drawing: Drawing | undefined,
  drawn: RefObject<ReadonlyArray<DrawnLine>>,
  plotted: ReadonlyArray<InventoryLine>,
  focus: LineKey | undefined
) {
  useEffect(() => {
    if (drawing === undefined || drawing.removed()) return
    const lines = drawn.current
    const focused = plotted.some(({ key }) => key === focus) ? focus : undefined
    for (const { key, series, color } of lines)
      series.applyOptions({
        color:
          focused === undefined || key === focused
            ? color
            : Effect.runSync(withAlpha(color, 0.3)),
        lineWidth: key === focused ? 3 : 2,
      })
  }, [drawing, drawn, plotted, focus])
}

// The shown Avg lines: each a dashed price line on the candles at its
// price, in its line's colour, and `AvgLabels` draws its label, whole,
// `AK [F] avg buy 1,245`, where the pane holds it, else compact or counted
// in a `+N more`: the text copy keeps every whole figure.
function useAvgLines(
  drawing: Drawing | undefined,
  avgLines: ReadonlyArray<ShownAvgLine>
) {
  useEffect(() => {
    if (drawing === undefined) return
    const resolved = avgLines.map(({ price, label, compact, color }) => ({
      price,
      text: label,
      compact,
      color: Effect.runSync(resolveColor(drawing.palette, color)),
    }))
    const drawn = resolved.map(({ price, color }) =>
      drawing.candles.createPriceLine({
        price,
        color,
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: false,
        title: "",
      })
    )
    const labels = Effect.runSync(
      makeAvgLabels(resolved, {
        ink: drawing.palette.canvas,
        more: drawing.palette.muted,
      })
    )
    drawing.candles.attachPrimitive(labels)
    return () => {
      if (drawing.removed()) return
      for (const line of drawn) drawing.candles.removePriceLine(line)
      drawing.candles.detachPrimitive(labels)
    }
  }, [drawing, avgLines])
}

// The pointer over a line's tag on the net axis focuses that line, and
// leaving it unfocuses it.
function useTagFocus(
  drawing: Drawing | undefined,
  host: RefObject<HTMLDivElement | null>,
  tags: RefObject<LineTagsOf | undefined>,
  onFocus: (key: LineKey | undefined) => void
) {
  useEffect(() => {
    const element = host.current
    if (drawing === undefined || element === null) return
    let focused: string | undefined
    const set = (key: string | undefined) => {
      if (key === focused) return
      focused = key
      onFocus(key as LineKey | undefined)
    }
    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect()
      const x = event.clientX - box.left
      const { chart } = drawing
      const onAxis =
        x >= chart.priceScale("left").width() + chart.timeScale().width()
      set(onAxis ? tags.current?.tagAt(event.clientY - box.top) : undefined)
    }
    const leave = () => set(undefined)
    element.addEventListener("pointermove", move)
    element.addEventListener("pointerleave", leave)
    return () => {
      element.removeEventListener("pointermove", move)
      element.removeEventListener("pointerleave", leave)
    }
  }, [drawing, host, tags, onFocus])
}

// Whether two views differ by more than rounding.
const viewsDiffer = (a: View, b: View) =>
  Effect.succeed(Math.abs(a.from - b.from) + Math.abs(a.to - b.to) > 1e-6)

// The days in view: the whole Range for another Range or stock, both price
// axes fitted again; through anything else, a resize too, the days kept.
// Held inside the Range, and reported as they change.
function useView(
  drawing: Drawing | undefined,
  // Another Range or stock: what fits the whole Range again.
  fitFor: string,
  days: number,
  onView: (span: DaySpan) => void
) {
  // Undefined while the view shows the whole Range, at any width.
  const kept = useRef<View>(undefined)
  // What the view last fitted the whole Range for.
  const fitted = useRef("")
  const report = useRef(onView)
  useEffect(() => {
    report.current = onView
  })
  useEffect(() => {
    if (drawing === undefined) return
    const { chart } = drawing
    fitted.current = fitFor
    kept.current = undefined
    chart.timeScale().fitContent()
    for (const side of ["left", "right"])
      chart.priceScale(side).setAutoScale(true)
  }, [drawing, fitFor])
  useEffect(() => {
    if (drawing === undefined) return
    const timeScale = drawing.chart.timeScale()
    let width = timeScale.width()
    let shown: DaySpan | undefined
    const hold = () => {
      // A day may be as wide as the plot when it is the whole Range, and
      // half the plot otherwise, as Lightweight Charts 5.2.1 holds it by
      // default (:6562): at half, a fit of one day shows the day before it.
      timeScale.applyOptions({
        maxBarSpacing: timeScale.width() / Math.max(1, Math.min(days, 2)),
      })
      const view = kept.current
      if (view === undefined) timeScale.fitContent()
      else
        timeScale.setVisibleLogicalRange(Effect.runSync(clampView(view, days)))
    }
    const changed = (range: LogicalRange | null) => {
      if (range === null) return
      // A resize: the library moved the view, not the member.
      if (timeScale.width() !== width) {
        width = timeScale.width()
        hold()
        return
      }
      const view = Effect.runSync(clampView(range, days))
      if (Effect.runSync(viewsDiffer(view, range))) {
        timeScale.setVisibleLogicalRange(view)
        return
      }
      kept.current = Effect.runSync(showsAll(view, days)) ? undefined : view
      const span = Effect.runSync(daysInView(view, days))
      if (shown?.[0] === span[0] && shown[1] === span[1]) return
      shown = span
      report.current(span)
    }
    const sized = () => changed(timeScale.getVisibleLogicalRange())
    timeScale.subscribeVisibleLogicalRangeChange(changed)
    timeScale.subscribeSizeChange(sized)
    hold()
    changed(timeScale.getVisibleLogicalRange())
    return () => {
      timeScale.unsubscribeVisibleLogicalRangeChange(changed)
      timeScale.unsubscribeSizeChange(sized)
    }
  }, [drawing, days])
}

// Where the pointer is on `drawing`, drawn in `element`.
const geometryOf = (
  { chart, candles: series }: Drawing,
  element: HTMLElement,
  days: number,
  candles: CandleColumns
) =>
  Effect.sync((): DayGeometry => {
    const timeScale = chart.timeScale()
    // The pointer's x on the time scale, right of the price axis.
    const scaleX = (clientX: number) =>
      clientX -
      element.getBoundingClientRect().left -
      chart.priceScale("left").width()
    const dayAt = (clientX: number) => {
      const logical = timeScale.coordinateToLogical(scaleX(clientX))
      if (logical === null) return undefined
      return Math.min(days - 1, Math.max(0, Math.round(logical)))
    }
    // The pointer's y in the pane, while it is over it.
    const plotY = (clientY: number) => {
      const height = chart.panes()[0]?.getHeight() ?? 0
      const y = clientY - element.getBoundingClientRect().top
      return y >= 0 && y <= height ? y : undefined
    }
    // Whether (`x`, `y`) is on candle `k`'s body, on `day`.
    const onBody = (k: number, day: number, x: number, y: number) => {
      const centre = timeScale.logicalToCoordinate(day as Logical) ?? Number.NaN
      const half = Math.max(BODY_SLOP, timeScale.options().barSpacing * BODY)
      const ends = [candles.open[k] ?? 0, candles.close[k] ?? 0].map(
        (at) => series.priceToCoordinate(at) ?? Number.NaN
      )
      return (
        Math.abs(x - centre) <= half &&
        y >= Math.min(...ends) - BODY_SLOP &&
        y <= Math.max(...ends) + BODY_SLOP
      )
    }
    return {
      dayAt,
      areaAt: (clientX, clientY) => {
        const box = element.getBoundingClientRect()
        const x = clientX - box.left
        const left = chart.priceScale("left").width()
        if (x < left || x > left + timeScale.width()) return "price"
        const panes = chart
          .panes()
          .reduce((sum, pane) => sum + pane.getHeight(), 0)
        return clientY - box.top > panes ? "time" : "plot"
      },
      panBy: (dx) => {
        const range = timeScale.getVisibleLogicalRange()
        if (range === null) return
        const shift = -dx / timeScale.options().barSpacing
        timeScale.setVisibleLogicalRange(
          Effect.runSync(
            clampView({ from: range.from + shift, to: range.to + shift }, days)
          )
        )
      },
      fit: () => timeScale.fitContent(),
      priceAt: (clientY) => {
        const y = plotY(clientY)
        const at = y === undefined ? null : series.coordinateToPrice(y)
        return at === null || candles.day.length === 0
          ? undefined
          : Effect.runSync(priceLabel(at))
      },
      candleAt: (clientX, clientY) => {
        const day = dayAt(clientX)
        const y = plotY(clientY)
        const k = day === undefined ? -1 : candles.day.indexOf(day)
        return day !== undefined &&
          y !== undefined &&
          k >= 0 &&
          onBody(k, day, scaleX(clientX), y)
          ? day
          : undefined
      },
    }
  })

interface CanvasProps {
  readonly code: StockCode
  readonly days: ReadonlyArray<WibDate>
  // The Range asked for, its first and last day: another fits the whole of
  // it, though it may hold the same days.
  readonly range: readonly [from: WibDate, to: WibDate]
  readonly built: ReadonlyArray<boolean>
  readonly candles: CandleColumns
  readonly lines: ReadonlyArray<InventoryLine>
  readonly scale: Scale
  readonly marked: number | undefined
  readonly pinned: boolean
  readonly selection: DaySpan | undefined
  readonly onHover: (day: number | undefined) => void
  readonly onPin: (day: number) => void
  readonly onSelect: (span: DaySpan) => void
  // The price under the pointer while it is over the pane, labelled.
  readonly onPrice: (price: string | undefined) => void
  // The first and last day in view, as they change.
  readonly onView: (span: DaySpan) => void
  // The Avg lines shown on the price axis.
  readonly avgLines: ReadonlyArray<ShownAvgLine>
  // The read's ex-dates, each marked with its corporate action.
  readonly exDates: BrokerInventoryRead["exDates"]
  // The pointer on a line's tag, or off it.
  readonly onFocus: (key: LineKey | undefined) => void
  // The focused broker, whose line stands out.
  readonly focus: LineKey | undefined
}

// A zoom or pan moves the days under a pointer held still: once the library
// has laid the view out, the pointer reads the day and price now under it.
function useRereadOnView(drawing: Drawing | undefined, reread: () => void) {
  const latest = useRef(reread)
  useEffect(() => {
    latest.current = reread
  })
  useEffect(() => {
    if (drawing === undefined) return
    const timeScale = drawing.chart.timeScale()
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => latest.current())
    }
    timeScale.subscribeVisibleLogicalRangeChange(later)
    return () => {
      cancelAnimationFrame(frame)
      timeScale.unsubscribeVisibleLogicalRangeChange(later)
    }
  }, [drawing])
}

// The pointer on the canvas, read through its geometry, and read again
// as the view moves under it.
function useCanvasPointer(
  drawing: Drawing | undefined,
  host: RefObject<HTMLDivElement | null>,
  props: CanvasProps
) {
  const { code, days, candles } = props
  const navigate = useNavigate()
  const pointer = useDayPointer({
    geometry: () =>
      drawing === undefined || host.current === null
        ? undefined
        : Effect.runSync(
            geometryOf(drawing, host.current, days.length, candles)
          ),
    onHover: props.onHover,
    onPin: props.onPin,
    onSelect: props.onSelect,
    onPrice: props.onPrice,
    onCandle: (day) => {
      const opened = days[day]
      if (opened !== undefined)
        void navigate({ to: "/market-ocean", search: { code, day: opened } })
    },
  })
  useRereadOnView(drawing, pointer.reread)
  return pointer
}

export default function BrokerInventoryCanvas(props: CanvasProps) {
  const { code, days, candles } = props
  const host = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState<Drawing>()
  const { drag, overCandle, handlers } = useCanvasPointer(drawing, host, props)

  useEffect(() => {
    const element = host.current
    if (element === null) return
    const made = Effect.runSync(draw(element))
    setDrawing(made)
    return made.remove
  }, [])
  useCandles(drawing, days, candles)
  const { tags, lineSeries } = useLines(
    drawing,
    days,
    props.built,
    props.lines,
    props.scale
  )
  useLineFocus(drawing, lineSeries, props.lines, props.focus)
  useAvgLines(drawing, props.avgLines)
  useTagFocus(drawing, host, tags, props.onFocus)
  useBands(drawing, props.built, drag ?? props.selection)
  useMarker(drawing, days, props.marked, props.pinned)
  useExDates(drawing, days, props.exDates)
  useView(
    drawing,
    `${code} ${props.range.join(" ")}`,
    days.length,
    props.onView
  )

  return (
    <div
      ref={host}
      data-chart-host=""
      className={`size-full touch-pan-y select-none ${overCandle ? "cursor-pointer" : "cursor-crosshair"}`}
      {...handlers}
    />
  )
}
