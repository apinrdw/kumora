// Lightweight Charts, loaded only in the browser (live-chart.tsx lazy-loads
// this module inside ClientOnly), so the Worker never bundles or runs it.
import {
  INDEX_CODES,
  marketMomentAt,
  type Candle,
  type Footprint,
  type RelayGap,
  MINUTE_MS,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import {
  CandlestickSeries,
  createChart,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type ISeriesPrimitive,
  type MouseEventParams,
  type SeriesAttachedParameter,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts"
import { useEffect, useRef, useState } from "react"

import {
  behindStrip,
  chartMinutes,
  leftOfStrip,
  windowAround,
} from "@/lib/chart-nav"
import { DAY_PROFILES_LOOK } from "@/lib/day-profiles-look"
import { cursorLogical } from "@/lib/replay"

import { attachBookEventMarks } from "./book-event-marks"
import type { BookEventStore } from "./book-event-store"
import { attachBookHeatmap } from "./book-heatmap"
import type { CandleChange, CandleStore } from "./candle-store"
import { subscribeClicks } from "./chart-click"
import type { ChartPair } from "./chart-pair"
import { CHART_SCALE_WIDTH, crosshairTime, tickMark } from "./chart-time"
import { watchZoom } from "./chart-zoom"
import { CursorLine } from "./cursor-line"
import { makeDayProfiles } from "./day-profiles"
import type { DayProfilesRead } from "./day-profiles-header"
import type { HeatmapStore } from "./heatmap-store"
import { useIndicativeLine, type DrawnCandles } from "./indicative-line"
import { makeListenerStore, type ListenerStore } from "./listener-store"
import { attachOrderFlowMarks, type OrderFlowTipAt } from "./order-flow-marks"
import { OrderFlowTip } from "./order-flow-tip"
import { idxPriceAxis } from "@/components/price-axis"
import type { ReplayCursor } from "./replay-cursor"
import { attachSweepBubbles } from "./sweep-bubbles"
import type { SweepStore } from "./sweep-store"
import { savedZoom, saveZoom } from "./use-chart-settings"
import { makeVolumePane, volumeBar } from "./volume-pane"

// Lightweight Charts 5.2.1's own bar spacing, px a minute: the candle chart's
// time zoom until the viewer zooms it.
const BAR_SPACING_DEFAULT = 6

const timeOf = (candle: Candle) =>
  Effect.sync(
    () => (DateTime.toEpochMillis(candle.minute) / 1000) as UTCTimestamp
  )

// The first candle of session 1 and of session 2. The break and the night are
// closed up, so a thin line marks where each session starts.
const sessionStarts = Effect.fnUntraced(function* (
  candles: ReadonlyArray<Candle>
) {
  const starts: Array<UTCTimestamp> = []
  let previous: string | undefined
  for (const candle of candles) {
    const moment = yield* marketMomentAt(candle.minute).pipe(Effect.option)
    const current = Option.getOrUndefined(
      Option.map(moment, (held) => held.phase)
    )
    if (
      (current === "session-1" || current === "session-2") &&
      current !== previous
    )
      starts.push(yield* timeOf(candle))
    previous = current
  }
  return starts
})

// Draws a 1-pixel vertical line at each session start, behind the candles.
class SessionLines implements ISeriesPrimitive<Time> {
  private times: ReadonlyArray<UTCTimestamp> = []
  private attachedTo: SeriesAttachedParameter<Time> | undefined
  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) =>
      target.useBitmapCoordinateSpace((scope) => {
        const timeScale = this.attachedTo?.chart.timeScale()
        if (timeScale === undefined) return
        scope.context.fillStyle = this.color
        const width = Math.max(1, Math.floor(scope.horizontalPixelRatio))
        for (const time of this.times) {
          const x = timeScale.timeToCoordinate(time)
          if (x === null) continue
          scope.context.fillRect(
            Math.round(x * scope.horizontalPixelRatio),
            0,
            width,
            scope.bitmapSize.height
          )
        }
      }),
  }
  private readonly views: ReadonlyArray<IPrimitivePaneView> = [
    { zOrder: () => "bottom", renderer: () => this.renderer },
  ]

  constructor(private readonly color: string) {}

  attached(parameter: SeriesAttachedParameter<Time>) {
    this.attachedTo = parameter
  }

  detached() {
    this.attachedTo = undefined
  }

  setTimes(times: ReadonlyArray<UTCTimestamp>) {
    this.times = times
    this.attachedTo?.requestUpdate()
  }

  paneViews() {
    return this.views
  }
}

// Shades each relay gap's minutes, drawn as whitespace bars since the gap has
// no candles, as not recorded, behind the candles.
class GapShades implements ISeriesPrimitive<Time> {
  private runs: ReadonlyArray<ReadonlyArray<UTCTimestamp>> = []
  private attachedTo: SeriesAttachedParameter<Time> | undefined
  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) =>
      target.useBitmapCoordinateSpace((scope) => {
        const timeScale = this.attachedTo?.chart.timeScale()
        if (timeScale === undefined) return
        const half = timeScale.options().barSpacing / 2
        scope.context.fillStyle = this.color
        for (const run of this.runs) {
          const first = timeScale.timeToCoordinate(run[0]!)
          const last = timeScale.timeToCoordinate(run.at(-1)!)
          if (first === null || last === null) continue
          const left = Math.round((first - half) * scope.horizontalPixelRatio)
          const right = Math.round((last + half) * scope.horizontalPixelRatio)
          scope.context.fillRect(left, 0, right - left, scope.bitmapSize.height)
        }
      }),
  }
  private readonly views: ReadonlyArray<IPrimitivePaneView> = [
    { zOrder: () => "bottom", renderer: () => this.renderer },
  ]

  constructor(private readonly color: string) {}

  attached(parameter: SeriesAttachedParameter<Time>) {
    this.attachedTo = parameter
  }

  detached() {
    this.attachedTo = undefined
  }

  setRuns(runs: ReadonlyArray<ReadonlyArray<UTCTimestamp>>) {
    this.runs = runs
    this.attachedTo?.requestUpdate()
  }

  paneViews() {
    return this.views
  }
}

// The selected code's candles and volume, drawn from the candle store. A
// snapshot redraws with `setData`; deltas go through `update`, at most once an
// animation frame, a closed minute's with the historical flag.
// With `cursor`, a recorded day: candles and volume after the cursor's minute
// are greyed under a cursor line at the cursor's second, and clicking a
// candle picks its minute. Each relay gap in `gaps` is shaded; a gap with no
// end yet is shaded once it ends, or on a recorded day up to the close. A
// stock's day profiles stand in columns over its right edge, and `profiles`
// hears their figures and those of the price pointed at. It moves with the footprint chart through `pair`.
export default function ChartCanvas({
  store,
  heatmap,
  sweeps,
  bookEvents,
  cursor,
  gaps,
  pair,
  profiles,
}: {
  store: CandleStore
  // The selected code's book heatmap, shaded behind the candles.
  heatmap?: HeatmapStore | undefined
  // The selected code's sweeps, drawn as bubbles; none for an index.
  sweeps?: SweepStore | undefined
  // The selected code's book events, marked on the heatmap, and its order
  // flow events, marked above or below their candles.
  bookEvents?: BookEventStore | undefined
  cursor?: ReplayCursor | undefined
  gaps: ReadonlyArray<RelayGap>
  pair: ChartPair
  profiles: ListenerStore<DayProfilesRead>
}) {
  const host = useRef<HTMLDivElement>(null)
  const shownGaps = useRef(gaps)
  const redrawGaps = useRef<() => void>(undefined)
  // Every time point the candles draw, epoch seconds ascending, whitespace
  // included: the cursor line's and the marks' place among them.
  const shownTimes = useRef<ReadonlyArray<number>>([])
  // The candle series, once drawn, for what goes on it from React.
  const [layer, setLayer] = useState<DrawnCandles | null>(null)
  useIndicativeLine(layer, store.code)
  const [orderFlowTip] = useState(() =>
    Effect.runSync(makeListenerStore<OrderFlowTipAt | undefined>(undefined))
  )

  useEffect(() => {
    const element = host.current
    if (element === null) return
    const css = getComputedStyle(document.documentElement)
    const token = (name: string) => css.getPropertyValue(name).trim()
    const up = token("--semantic-up")
    const down = token("--semantic-down")
    // An index's values are fractional points, not prices on IDX
    // ticks, so its chart keeps the library's decimal axis and grid lines.
    const anIndex = INDEX_CODES.includes(store.code)
    const zoom = savedZoom("candles")
    const chart = createChart(element, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: token("--text-muted"),
        fontSize: 11,
      },
      // A stock's price axis draws the horizontal lines, on IDX ticks.
      grid: {
        vertLines: { color: token("--chart-grid") },
        horzLines: anIndex
          ? { color: token("--chart-grid") }
          : { visible: false },
      },
      rightPriceScale: {
        borderColor: token("--border-subtle"),
        minimumWidth: CHART_SCALE_WIDTH,
      },
      timeScale: {
        borderColor: token("--border-subtle"),
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        // A candle that takes a relay gap's blank minute scrolls the chart on,
        // as one in a minute of its own does.
        allowShiftVisibleRangeOnWhitespaceReplacement: true,
        tickMarkFormatter: tickMark,
        barSpacing: zoom.barSpacing ?? BAR_SPACING_DEFAULT,
      },
      localization: { locale: "en-US", timeFormatter: crosshairTime },
      // On a phone a vertical swipe scrolls the page, not the
      // chart; a horizontal one pans both charts through the pair.
      handleScroll: { vertTouchDrag: false },
      // The chart's own reset would go back to the saved zoom, and jump to
      // the latest minute: `watchZoom` hears the double click instead.
      handleScale: { axisDoubleClickReset: { time: false } },
    })
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      wickUpColor: up,
      wickDownColor: down,
      borderVisible: false,
    })
    candles
      .priceScale()
      .applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } })
    const { strip, follow } = Effect.runSync(
      makeDayProfiles({
        chart,
        series: candles,
        element,
        store,
        cursor,
        shown: !anIndex,
        read: profiles,
        colors: {
          poc: token("--semantic-warning"),
          volume: token("--chart-volume"),
          up,
          down,
          middle: `${token("--text-muted")}80`,
          tpo: token("--text-secondary"),
          band: `${token("--text-primary")}${DAY_PROFILES_LOOK.bandAlpha}`,
          pointed: token("--text-primary"),
          ground: token("--bg-canvas"),
          edge: token("--border-subtle"),
          text: token("--text-secondary"),
        },
      })
    )
    const unzoom = watchZoom({
      chart,
      element,
      series: candles,
      // Decision: a strip's chart is only as wide as the plot left of it
      // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
      base: strip.fit(candles),
      stretch: zoom.priceStretch,
      zoomed: (change) => {
        switch (change._tag) {
          case "Time":
            return saveZoom("candles", { barSpacing: change.barSpacing })
          case "TimeReset": {
            const timeScale = chart.timeScale()
            const shown = timeScale.getVisibleLogicalRange()
            // Decision: a strip's chart is only as wide as the plot left of it
            // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
            const share = strip.share()
            if (shown !== null)
              timeScale.setVisibleLogicalRange(
                Effect.runSync(
                  leftOfStrip(shown, share).pipe(
                    Effect.flatMap((seen) =>
                      windowAround(
                        (seen.from + seen.to) / 2,
                        (timeScale.width() * (1 - share)) / BAR_SPACING_DEFAULT
                      )
                    ),
                    Effect.flatMap((seen) => behindStrip(seen, share))
                  )
                )
              )
            return saveZoom("candles", { barSpacing: undefined })
          }
          case "Price":
            return saveZoom("candles", { priceStretch: change.stretch })
          case "PriceReset":
            return saveZoom("candles", { priceStretch: undefined })
        }
      },
    })
    const grey = token("--text-muted")
    const volume = Effect.runSync(
      makeVolumePane(
        chart,
        {
          buy: up,
          sell: down,
          none: `${grey}aa`,
          later: `${grey}33`,
        },
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        strip.fit
      )
    )
    setLayer({ series: candles, covered: strip.share })
    const axis = anIndex
      ? undefined
      : Effect.runSync(
          idxPriceAxis(candles, {
            text: token("--text-muted"),
            grid: token("--chart-grid"),
          })
        )
    const sessions = new SessionLines(token("--border-subtle"))
    candles.attachPrimitive(sessions)
    const shades = new GapShades(`${grey}26`)
    candles.attachPrimitive(shades)

    const cursorMinute = () =>
      cursor === undefined
        ? Number.POSITIVE_INFINITY
        : Math.floor(cursor.state().at / MINUTE_MS) * MINUTE_MS
    let shownMinute = cursorMinute()
    const later = (candle: Candle) =>
      DateTime.toEpochMillis(candle.minute) > shownMinute
    const bar = (candle: Candle, time: UTCTimestamp) => ({
      time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      ...(later(candle) && { color: `${grey}55`, wickColor: `${grey}55` }),
    })
    // Each minute's footprint, by its time: its volume bar's sides.
    let footprints = new Map<number, Footprint>()
    const volumeOf = (candle: Candle, time: UTCTimestamp) =>
      Effect.runSync(
        volumeBar(time, candle, footprints.get(time), later(candle))
      )
    const stopHeatmap =
      heatmap &&
      attachBookHeatmap(
        candles,
        heatmap,
        cursor,
        { bid: up, offer: down },
        (slices) => {
          element.dataset.heatmapSlices = String(slices)
        }
      )
    const bubbles =
      sweeps === undefined
        ? undefined
        : attachSweepBubbles({
            chart,
            series: candles,
            store: sweeps,
            cursor,
            colors: {
              buy: up,
              sell: down,
              big: token("--semantic-warning"),
              selected: token("--accent-primary"),
            },
            marks: element,
            strip,
          })
    const orderFlow =
      bookEvents &&
      attachOrderFlowMarks({
        chart,
        series: candles,
        store: bookEvents,
        candles: store,
        cursor,
        colors: {
          buy: up,
          sell: down,
          edge: token("--bg-canvas"),
          picked: token("--accent-primary"),
        },
        marks: element,
        tip: orderFlowTip,
        strip,
        times: () => shownTimes.current,
      })
    const marker = new CursorLine(token("--text-primary"), element)
    if (cursor !== undefined) candles.attachPrimitive(marker)

    // The minutes drawn as candles, so a delta can tell a closed minute from
    // a new one, and the series' last bar, candle or gap whitespace: a candle
    // before it can only go in with the historical flag, or by redrawing.
    let drawn = new Set<number>()
    let latest = 0
    const placeCursor = () => {
      if (cursor !== undefined)
        marker.setLogical(
          Effect.runSync(cursorLogical(shownTimes.current, cursor.state().at))
        )
    }
    const redraw = () => {
      const all = store.candles()
      footprints = new Map(
        store
          .footprints()
          .map((footprint) => [
            DateTime.toEpochMillis(footprint.minute) / 1000,
            footprint,
          ])
      )
      const times = Effect.runSync(Effect.forEach(all, timeOf))
      drawn = new Set(times)
      const newest = times.at(-1) ?? 0
      // The chart closes gaps up, so a relay gap's minutes go in
      // as whitespace bars, which give it width to shade.
      const runs = Effect.runSync(
        chartMinutes(
          times.map((time) => time * 1000),
          shownGaps.current,
          cursor === undefined ? newest * 1000 : cursor.day.close
        )
      ).runs.map((run) => run.map((minute) => (minute / 1000) as UTCTimestamp))
      const blank = runs.flat()
      latest = Math.max(newest, blank.at(-1) ?? 0)
      // Decision: a strip's chart is only as wide as the plot left of it
      // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
      strip.beforeData()
      candles.setData(
        [
          ...all.map((candle, index) => bar(candle, times[index]!)),
          ...blank.map((time) => ({ time })),
        ].sort((a, b) => a.time - b.time)
      )
      // Decision: the candle chart's volume series hold every minute its candles do
      // (apps/dashboard/docs/adr/0176-the-candle-charts-volume-series-hold-every-minute-its-candles-do.md)
      volume.setData(
        all.map((candle, index) => volumeOf(candle, times[index]!)),
        blank
      )
      sessions.setTimes(Effect.runSync(sessionStarts(all)))
      shades.setRuns(runs)
      axis?.setPrice(all.at(-1)?.close)
      shownTimes.current = [...drawn, ...blank].sort((a, b) => a - b)
      placeCursor()
    }
    redraw()
    redrawGaps.current = redraw

    // The cursor moved: its line follows; in another minute, grey again
    // from there.
    const stopCursor = cursor?.subscribe(() => {
      const minute = cursorMinute()
      if (minute === shownMinute) return placeCursor()
      shownMinute = minute
      redraw()
    })
    // A click or a tap on an order flow mark pins its tooltip, and one on a
    // bubble picks its sweep, each found by its own hit test; anywhere else,
    // a recorded day's minute. One on the strip of columns picks none of them.
    // Decision: a strip's chart is only as wide as the plot left of it
    // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
    const click = (parameter: MouseEventParams<Time>) => {
      if (orderFlow?.click(parameter) === true) return
      if (bubbles?.click(parameter) === true) return
      if (strip.covers(parameter)) return
      if (cursor !== undefined && parameter.time !== undefined)
        cursor.pickMinute((parameter.time as UTCTimestamp) * 1000)
    }
    // A double click counts as a click. Lightweight Charts 5.2.1
    // calls no click subscriber for a second click within 500 ms and 5 px
    // of the first (MouseEventHandler's mouseup handler), so a quick second
    // click on a bubble would select nothing.
    const unclick = Effect.runSync(
      subscribeClicks({ chart, element, clicked: click, doubles: true })
    )

    let reset = false
    // Each changed minute's candle, by its time.
    const pending = new Map<UTCTimestamp, Candle>()
    let frame = 0
    const flush = () => {
      frame = 0
      const changed = [...pending].sort(([a], [b]) => a - b)
      pending.clear()
      // A minute the chart has never drawn, before its latest one, can only
      // go in by redrawing.
      if (
        reset ||
        changed.some(([time]) => time < latest && !drawn.has(time))
      ) {
        reset = false
        redraw()
        return
      }
      let starts = false
      // Decision: a strip's chart is only as wide as the plot left of it
      // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
      strip.beforeData()
      for (const [time, candle] of changed) {
        const historical = time < latest
        candles.update(bar(candle, time), historical)
        volume.update(volumeOf(candle, time), historical)
        if (!drawn.has(time)) {
          starts = true
          if (!shownTimes.current.includes(time))
            shownTimes.current = [...shownTimes.current, time].sort(
              (a, b) => a - b
            )
        }
        drawn.add(time)
        latest = Math.max(latest, time)
      }
      if (starts) {
        sessions.setTimes(Effect.runSync(sessionStarts(store.candles())))
        placeCursor()
      }
      axis?.setPrice(store.candles().at(-1)?.close)
    }
    const unsubscribe = store.subscribe((change: CandleChange) => {
      if (change._tag !== "Update") reset = true
      else {
        const times = Effect.runSync(Effect.forEach(change.candles, timeOf))
        change.candles.forEach((candle, index) =>
          pending.set(times[index]!, candle)
        )
        for (const footprint of change.footprints)
          footprints.set(
            DateTime.toEpochMillis(footprint.minute) / 1000,
            footprint
          )
      }
      if (frame === 0) frame = requestAnimationFrame(flush)
    })
    const unpair = pair.attachCandles(
      { chart, series: candles, element, strip },
      { shade: `${token("--text-primary")}1a`, edge: token("--accent-primary") }
    )
    // Last, over the drawings above.
    const unstrip = strip.attach([candles, volume.series[0]])
    const stopProfiles = follow()
    return () => {
      stopProfiles()
      unclick()
      unstrip()
      unpair()
      unzoom()
      redrawGaps.current = undefined
      stopHeatmap?.()
      bubbles?.detach()
      orderFlow?.detach()
      unsubscribe()
      stopCursor?.()
      cancelAnimationFrame(frame)
      setLayer(null)
      chart.remove()
    }
  }, [store, heatmap, sweeps, bookEvents, orderFlowTip, cursor, pair, profiles])

  useEffect(() => {
    shownGaps.current = gaps
    redrawGaps.current?.()
  }, [gaps])

  // The book events' marks, on the candle series once it is drawn.
  useEffect(() => {
    const element = host.current
    if (layer === null || element === null || bookEvents === undefined) return
    const css = getComputedStyle(document.documentElement)
    const token = (name: string) => css.getPropertyValue(name).trim()
    return attachBookEventMarks(
      layer.series,
      bookEvents,
      cursor,
      {
        bid: token("--semantic-up"),
        offer: token("--semantic-down"),
        edge: token("--bg-canvas"),
        picked: token("--accent-primary"),
      },
      element,
      () => shownTimes.current
    )
  }, [layer, bookEvents, cursor])

  return (
    <>
      {/* Size contained: a drawn canvas would hold the plot open, and a header
          that gains a line would lengthen the page instead. */}
      <div
        ref={host}
        className="h-[420px] w-full lg:h-auto lg:min-h-[420px] lg:flex-1 lg:contain-size"
        data-chart="candles"
      />
      {bookEvents !== undefined && (
        <OrderFlowTip tip={orderFlowTip} store={bookEvents} />
      )}
    </>
  )
}
