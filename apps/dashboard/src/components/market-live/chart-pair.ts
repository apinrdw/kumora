// How the candle chart and the footprint chart move together (spec
// apinrdw/kumora#263, "Own zoom", "Pan sync" and "Window band"). The page makes
// one pair per selected code; each chart canvas attaches its chart once drawn,
// and the page calls `jumpTo` when a sweep is picked, in the log or on the
// candle chart, and `landOn` when an event is, in the Book readout's list or
// by a link. Both charts draw the same minutes (lib/chart-nav.ts
// `chartMinutes`), so a logical bar index is the same minute on each.
//
// - The footprint chart opens and refits at its window's width, 10 whole
//   minutes until the viewer zooms it: on every jump and when its width
//   changes, around its current middle.
// - A pan gesture on either chart (a drag, the coast after a touch, a
//   horizontal wheel) moves the other by the same minutes; a zoom never
//   propagates, and neither does a range change no gesture made. The pair
//   holds the two ranges a fixed number of minutes apart through a gesture,
//   because range events arrive a frame late.
// - The crosshair follows the pointer's time on the other chart, unless that
//   one has a pointer of its own.
// - The candle chart shades the footprint chart's minutes, and a click on it
//   moves the footprint chart there.
//
// The module imports Lightweight Charts' types only, so the page can make a
// pair on the server.
import { MINUTE_MS } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import type {
  IChartApi,
  ISeriesApi,
  LogicalRange,
  MouseEventParams,
  SeriesType,
  Time,
} from "lightweight-charts"

import { eventKey } from "@/lib/book-events"
import {
  centredOn,
  panShift,
  windowAround,
  type BarRange,
} from "@/lib/chart-nav"
import { windowOfLast } from "@/lib/footprint"

import type { BookEventStore } from "./book-event-store"
import { subscribeClicks } from "./chart-click"
import { subscribeHover } from "./chart-hover"
import { chartPartOf } from "./chart-part"
import type { ChartStrip } from "./chart-strip"
import { makeWindowBand } from "./window-band"

// The footprint chart opens on 10 whole minutes, the most whose cells
// read as text beside the sweep log. See spec apinrdw/kumora#263, "Chart 2".
// Once the viewer zooms it, its window keeps the minutes they zoomed to
// through every jump and resize, until a double click on its time axis brings
// back 10 (lib/chart-settings.ts `FootprintZoom`).
const WINDOW_MINUTES = 10

export interface PairedChart {
  readonly chart: IChartApi
  // The series the crosshair's price is read from and set on.
  readonly series: ISeriesApi<SeriesType, Time>
  readonly element: HTMLElement
  // The strip of columns over its plot's right edge, if it has one.
  // Decision: a strip's chart is only as wide as the plot left of it
  // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
  readonly strip?: ChartStrip | undefined
}

interface PairedFootprint extends PairedChart {
  // The minutes it draws, ascending (epoch ms).
  readonly minutes: () => ReadonlyArray<number>
  // How many minutes its window shows; none for the 10-minute default.
  readonly windowMinutes: () => number | undefined
}

export interface ChartPair {
  // The candle chart, which shades the footprint chart's minutes in `colors`.
  // Returns the detach.
  readonly attachCandles: (
    side: PairedChart,
    colors: { readonly shade: string; readonly edge: string }
  ) => () => void
  readonly attachFootprint: (side: PairedFootprint) => () => void
  // The footprint chart to its window around `minute` (a picked sweep's).
  readonly jumpTo: (minute: number) => void
  // Both charts to `minute` (a picked event's): the candle chart centred on
  // it and the footprint chart's window around it. A chart that hasn't drawn
  // its code yet goes there once it has, in place of its opening window: a
  // link lands on an event as its code's first snapshot arrives.
  readonly landOn: (minute: number) => void
  // The footprint chart to its window ending at the last minute at or before
  // `minute`, which is read as the window moves, a frame later: its opening
  // window, and a recorded day's cursor.
  readonly showUpTo: (minute: () => number) => void
  // The footprint chart to its window around its middle: its window's width
  // changed.
  readonly refit: () => void
}

type Fit =
  // `landing`: a picked event's minute, which waits out an `UpTo`.
  | {
      readonly _tag: "Around"
      readonly minute: number
      readonly landing: boolean
    }
  | { readonly _tag: "UpTo"; readonly minute: () => number }
  | { readonly _tag: "Middle"; readonly logical: number }

// A touch pan goes on for 3 s after the last finger lifts.
// Lightweight Charts 5.2.1 coasts the chart on (kinetic scroll) for at most
// 2.8 s, from its top speed of 7 px/ms, its damping of 0.997 a ms and its
// narrowest bar of 0.5 px, and tells no one when it stops.
const COAST_MS = 3_000

export const makeChartPair = () =>
  Effect.sync((): ChartPair => {
    let candles: PairedChart | undefined
    let footprint: PairedFootprint | undefined
    let band: Effect.Success<ReturnType<typeof makeWindowBand>> | undefined
    // The chart a gesture is panning; none after a fit, so a refit under a
    // held pointer stays the footprint chart's own.
    // Only a pan gesture moves the other chart, not every range
    // change on the chart the pointer last touched (spec apinrdw/kumora#263,
    // "Pan sync"). Lightweight Charts also moves a range, its width kept,
    // with no gesture: a new minute scrolls it on, a redraw shifts it, a
    // picked sweep centres the candle chart. See apinrdw/kumora#279.
    let panning: IChartApi | undefined
    // When the coast after a touch on it is over.
    let coastEnds: number | undefined
    // How many minutes the other chart's range starts after the panning one's:
    // the gesture holds it, so a new minute that scrolls both charts
    // mid-gesture moves the other chart once.
    let apart: number | undefined
    // The charts a pointer is on. Both, while a drag begun on one goes on over
    // the other, or once a finger has left its crosshair on one.
    const pointed = new Set<IChartApi>()
    // Each chart's last reported range.
    const reported = new Map<IChartApi, BarRange>()
    // The range this pair last set on each chart. Until the chart reports
    // it, that is where the chart is going: a frame late, or never when the
    // chart stops short at the end of its minutes. A gesture on the chart
    // itself forgets it.
    const sentTo = new Map<IChartApi, BarRange>()
    // The same range, kept through such a gesture: its report is the pair's
    // own move, never a pan, whoever pans by then.
    const echoes = new Map<IChartApi, BarRange>()
    const move = (chart: IChartApi, range: BarRange) => {
      sentTo.set(chart, range)
      echoes.set(chart, range)
      chart.timeScale().setVisibleLogicalRange(range)
    }

    let pending: Fit | undefined
    let frame = 0
    // The bar range a fit shows on the footprint chart, once it has minutes.
    const rangeOf = (fit: Fit) => {
      const count = footprint?.windowMinutes() ?? WINDOW_MINUTES
      if (fit._tag === "Middle")
        return Effect.runSync(windowAround(fit.logical, count))
      const minutes = footprint?.minutes() ?? []
      const minute = fit._tag === "UpTo" ? fit.minute() : fit.minute
      let index = -1
      while (index + 1 < minutes.length && minutes[index + 1]! <= minute)
        index++
      if (minutes.length === 0) return undefined
      // Before the first minute: the window opens on it.
      const at = Math.max(0, index)
      return Effect.runSync(
        fit._tag === "Around"
          ? windowAround(at, count)
          : windowOfLast(at + 1, count)
      )
    }
    // Fits the footprint chart on the next frame, the last fit asked winning. A
    // chart without a width or minutes keeps the fit until it has them: zooming
    // before the chart has a size crushes it to the right edge. A landing
    // still waiting is the one fit an `UpTo` leaves: the chart asks for its
    // opening window as its minutes arrive, after the event was picked.
    const landing = () => pending?._tag === "Around" && pending.landing
    const fit = (next: Fit) => {
      if (next._tag === "UpTo" && landing()) return
      pending = next
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        const side = footprint
        if (side === undefined || side.element.clientWidth === 0) return
        const range = rangeOf(next)
        if (range === undefined) return
        pending = undefined
        panning = undefined
        move(side.chart, range)
      })
    }
    // The minute the candle chart is still to centre on, a picked event's.
    let centring: number | undefined
    let centreFrame = 0
    // Centres the candle chart on `minute`'s bar on the next frame, or the
    // nearest after it. A chart not attached, without a width or with no bar
    // drawn keeps the minute until it has them.
    const centre = (minute: number) => {
      centring = minute
      cancelAnimationFrame(centreFrame)
      centreFrame = requestAnimationFrame(() => {
        centreFrame = 0
        const side = candles
        if (side === undefined || side.element.clientWidth === 0) return
        const timeScale = side.chart.timeScale()
        const index = timeScale.timeToIndex((minute / 1000) as Time, true)
        const shown =
          sentTo.get(side.chart) ?? timeScale.getVisibleLogicalRange()
        if (index === null || shown === null) return
        centring = undefined
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        move(
          side.chart,
          Effect.runSync(centredOn(index, shown, side.strip?.share()))
        )
      })
    }
    // Refits the window around its middle, or the fit still waiting.
    const refit = () => {
      if (pending !== undefined) return fit(pending)
      const chart = footprint?.chart
      const shown =
        chart === undefined
          ? null
          : (sentTo.get(chart) ?? chart.timeScale().getVisibleLogicalRange())
      if (shown !== null)
        fit({ _tag: "Middle", logical: (shown.from + shown.to) / 2 })
    }

    // Follows `side`'s range changes: marks them on its element, moves the
    // band, and through a pan gesture on it, moves the other chart by as
    // many minutes.
    const follow = (
      side: PairedChart,
      other: () => PairedChart | undefined
    ) => {
      const { chart, element } = side
      // Where the other chart is, or is going.
      const there = () => {
        const follower = other()
        return follower === undefined
          ? null
          : (sentTo.get(follower.chart) ??
              follower.chart.timeScale().getVisibleLogicalRange())
      }
      // Two fingers on the chart zoom it once they spread or close, unless the
      // first was dragging it by then. Everything such a pinch moves is its
      // zoom's, until what it left has been painted.
      let fingers = 0
      let pinching = false
      // A gesture starts on this chart. Reading its range first reports a
      // change not yet reported, while no gesture is open: it is no pan.
      const begin = () => {
        panning = undefined
        pinching = false
        const here = chart.timeScale().getVisibleLogicalRange()
        const target = there()
        panning = chart
        coastEnds = undefined
        sentTo.delete(chart)
        apart =
          here === null || target === null ? undefined : target.from - here.from
      }
      // The gesture is over. Reading the range reports its last step first,
      // which Lightweight Charts would report a frame late.
      const end = () => {
        if (panning !== chart) return
        chart.timeScale().getVisibleLogicalRange()
        panning = undefined
      }
      // Only a press on the bars pans. One on an axis leaves a coast to go on,
      // as Lightweight Charts does.
      // Decision: a strip's chart is only as wide as the plot left of it
      // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
      const onBars = ({ target }: MouseEvent | Touch) =>
        Effect.runSync(chartPartOf(chart, target))?._tag === "Plot"
      const start = (pans: boolean) => {
        if (pans) begin()
        else if (coastEnds === undefined) end()
      }
      // Lightweight Charts drags with the main button only, and a right
      // click may never report its button coming up. Heard as it hears them, by
      // the mouse's events: with another button held, the main one makes no
      // pointer event.
      const press = (event: MouseEvent) => {
        if (event.button === 0) start(onBars(event))
      }
      const touch = (event: TouchEvent) => {
        fingers = event.touches.length
        start([...event.touches].some(onBars))
      }
      // The button comes up wherever the pointer is by then.
      const release = (event: MouseEvent) => {
        if (event.button === 0) end()
      }
      const lift = (event: TouchEvent) => {
        fingers = event.touches.length
        if (panning !== chart) return
        if ([...event.touches].some(onBars)) {
          // The finger left on the bars pans the chart again.
          if (pinching)
            requestAnimationFrame(() => {
              chart.timeScale().getVisibleLogicalRange()
              pinching = false
            })
          return
        }
        if (pinching) return end()
        chart.timeScale().getVisibleLogicalRange()
        coastEnds = performance.now() + COAST_MS
      }
      // A horizontal wheel scrolls the chart at once, between the capturing
      // listener and the bubbling one. Any other wheel zooms in Lightweight
      // Charts 5.2.1: it reports a width change, then a shift that keeps the
      // bar under the pointer, and neither is a pan.
      const wheel = (event: WheelEvent) =>
        event.deltaX !== 0 && event.deltaY === 0 ? begin() : end()
      const heard = new AbortController()
      // In the capture phase: the chart's own handlers, below the element,
      // move it before a bubbling listener would hear the gesture.
      const capturing = { passive: true, capture: true, signal: heard.signal }
      element.addEventListener("mousedown", press, capturing)
      element.addEventListener("touchstart", touch, capturing)
      element.addEventListener("touchend", lift, capturing)
      element.addEventListener("touchcancel", lift, capturing)
      element.addEventListener("wheel", wheel, capturing)
      element.addEventListener("wheel", end, {
        passive: true,
        signal: heard.signal,
      })
      window.addEventListener("mouseup", release, capturing)
      // Whether `range` is where the pair itself last put this chart.
      const echoed = (range: BarRange) => {
        const echo = echoes.get(chart)
        if (
          echo === undefined ||
          Math.abs(echo.from - range.from) >= 1e-3 ||
          Math.abs(echo.to - range.to) >= 1e-3
        )
          return false
        echoes.delete(chart)
        sentTo.delete(chart)
        // A gesture that began before this move was painted measured from
        // the range before it.
        if (panning === chart) apart = undefined
        return true
      }
      // Moves the other chart by as many minutes as a pan went.
      const lead = (previous: BarRange, range: BarRange) => {
        const follower = other()
        const target = there()
        if (follower === undefined || target === null) return
        const panned = Effect.runSync(panShift(previous, range)) !== undefined
        if (!panned && fingers > 1) pinching = true
        // A time axis drag of a chart with a strip ends its coast: the strip
        // moves the chart to keep the zoom's place, which is no pan.
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        if (!panned && coastEnds !== undefined && side.strip?.share())
          return void (panning = undefined)
        // A zoom: the gesture goes on from as far apart as it leaves them.
        if (!panned || pinching) return void (apart = target.from - range.from)
        apart ??= target.from - previous.from
        const from = range.from + apart
        move(follower.chart, { from, to: from + target.to - target.from })
      }
      const moved = (range: LogicalRange | null) => {
        if (range === null) return
        element.dataset.from = range.from.toFixed(2)
        element.dataset.to = range.to.toFixed(2)
        if (side === footprint) band?.update()
        // The candle chart's bars were drawn, or it got its width.
        if (side === candles && centring !== undefined && centreFrame === 0)
          centre(centring)
        const previous = reported.get(chart)
        reported.set(chart, range)
        if (echoed(range)) return
        if (coastEnds !== undefined && performance.now() > coastEnds)
          panning = undefined
        if (panning === chart && previous !== undefined) lead(previous, range)
      }
      // The pair reads a chart's range when the chart attaches.
      // Lightweight Charts 5.2.1 reports a range only when it changes, and a
      // chart whose data was in the store when it mounted has its range
      // before the pair subscribes: with no report to measure from, the
      // first step of its first pan would not move the other chart.
      moved(chart.timeScale().getVisibleLogicalRange())
      chart.timeScale().subscribeVisibleLogicalRangeChange(moved)
      // The strip moves the chart as its columns come and go, which is no pan:
      // every range the pair holds for the chart moves with it, so the other
      // chart stays, and stays as far apart.
      const shiftBy = (held: Map<IChartApi, BarRange>, bars: number) => {
        const range = held.get(chart)
        if (range !== undefined)
          held.set(chart, { from: range.from + bars, to: range.to + bars })
      }
      const unroom = side.strip?.onRoom((bars) => {
        for (const held of [reported, sentTo, echoes]) shiftBy(held, bars)
        if (apart !== undefined && panning !== undefined)
          apart += panning === chart ? -bars : bars
      })
      // The crosshair at the pointer's time and price on the other chart.
      const crosshair = (parameter: MouseEventParams<Time>) => {
        if (parameter.point === undefined) pointed.delete(chart)
        else pointed.add(chart)
        const target = other()
        if (target === undefined || pointed.has(target.chart)) return
        const price =
          parameter.point === undefined || (parameter.paneIndex ?? 0) !== 0
            ? null
            : side.series.coordinateToPrice(parameter.point.y)
        // The time's minute is under the other chart's own strip.
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        const covered = (time: Time) => {
          if (target.strip === undefined) return false
          const x = target.chart.timeScale().timeToCoordinate(time)
          return x !== null && target.strip.covers({ point: { x } })
        }
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        if (
          parameter.time === undefined ||
          side.strip?.covers(parameter) === true ||
          price === null ||
          covered(parameter.time) ||
          target.chart.timeScale().getVisibleLogicalRange() === null
        )
          target.chart.clearCrosshairPosition()
        else
          target.chart.setCrosshairPosition(
            price,
            parameter.time,
            target.series
          )
      }
      const unhover = Effect.runSync(
        subscribeHover({ chart, hovered: crosshair })
      )
      return () => {
        heard.abort()
        unroom?.()
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(moved)
        unhover()
        pointed.delete(chart)
        reported.delete(chart)
        sentTo.delete(chart)
        echoes.delete(chart)
        if (panning === chart) panning = undefined
      }
    }

    return {
      attachCandles: (side, colors) => {
        candles = side
        const shade = Effect.runSync(
          makeWindowBand(
            () => {
              const shown = footprint?.chart
                .timeScale()
                .getVisibleLogicalRange()
              return shown ?? null
            },
            colors.shade,
            colors.edge
          )
        )
        band = shade
        side.series.attachPrimitive(shade)
        // A click on a minute moves the footprint chart there. A click on a
        // drawn object, a sweep bubble, is the object's: selecting the sweep
        // moves the footprint chart.
        // Decision: a strip's chart is only as wide as the plot left of it
        // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
        const click = (parameter: MouseEventParams<Time>) => {
          if (
            parameter.logical !== undefined &&
            parameter.hoveredObjectId === undefined &&
            side.strip?.covers(parameter) !== true
          )
            fit({ _tag: "Middle", logical: parameter.logical })
        }
        const unclick = Effect.runSync(
          subscribeClicks({
            chart: side.chart,
            element: side.element,
            clicked: click,
          })
        )
        const unfollow = follow(side, () => footprint)
        if (centring !== undefined) centre(centring)
        return () => {
          unfollow()
          unclick()
          side.series.detachPrimitive(shade)
          band = undefined
          candles = undefined
          // A landing it never showed was its code's.
          cancelAnimationFrame(centreFrame)
          centreFrame = 0
          centring = undefined
        }
      },
      attachFootprint: (side) => {
        footprint = side
        const unfollow = follow(side, () => candles)
        // A new width refits the window around its middle.
        let width = side.element.clientWidth
        const resized = new ResizeObserver(() => {
          const next = side.element.clientWidth
          if (next === width) return
          width = next
          refit()
        })
        resized.observe(side.element)
        if (pending !== undefined) fit(pending)
        band?.update()
        return () => {
          resized.disconnect()
          unfollow()
          cancelAnimationFrame(frame)
          footprint = undefined
          // A landing it never showed was its code's.
          if (landing()) pending = undefined
        }
      },
      jumpTo: (minute) => fit({ _tag: "Around", minute, landing: false }),
      landOn: (minute) => {
        centre(minute)
        fit({ _tag: "Around", minute, landing: true })
      },
      showUpTo: (minute) => fit({ _tag: "UpTo", minute }),
      refit,
    }
  })

// Lands `pair` on each event picked in `store`, in the Book readout's list or
// by a link, until the returned stop: an effect hook's body. The one picked
// before it listened lands too: a child's effect, the list's, runs before
// the page's. An unpick moves nothing.
export const landOnPicked = (
  store: BookEventStore,
  pair: Pick<ChartPair, "landOn">
) => {
  let last: string | undefined
  const land = () => {
    const picked = store.picked()
    if (picked === last) return
    last = picked
    const event = [...store.events(), ...store.orderFlowEvents()].find(
      (each) => Effect.runSync(eventKey(each)) === picked
    )
    if (event !== undefined)
      pair.landOn(
        Math.floor(DateTime.toEpochMillis(event.at) / MINUTE_MS) * MINUTE_MS
      )
  }
  land()
  return store.subscribe(land)
}
