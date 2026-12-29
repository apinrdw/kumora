// A strip of columns inside a chart's plot, between its bars and its price
// axis, each row level with the same price on the bars (spec
// apinrdw/kumora#1210, "Drawing inside Lightweight Charts"). The library has no
// such place, so the strip is a primitive over the plot's right edge, and this
// module makes the chart behave as if its plot ended where the strip starts.
// Loaded only in the browser, by the candle chart's canvas.
// Decision: a strip's chart is only as wide as the plot left of it
// (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
import { Effect } from "effect"
import type {
  AutoscaleInfoProvider,
  IChartApi,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  MouseEventParams,
  PrimitiveHoveredItem,
  SeriesType,
  Time,
} from "lightweight-charts"

import { leftOfStrip, type BarRange } from "@/lib/chart-nav"
import { DAY_PROFILES_LOOK } from "@/lib/day-profiles-look"

import { chartPartOf } from "./chart-part"
import { priceScaleOf, topView, viewOn } from "./pane-drawing"

type Series = ISeriesApi<SeriesType, Time>
type DrawTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0]
type DrawScope = Parameters<
  Parameters<DrawTarget["useBitmapCoordinateSpace"]>[0]
>[0]

// Where a column draws: `context` in bitmap pixels, already clipped to the
// column under its title and set to its title's font, text from its left and
// middle, `left` and `width` its box, and the pixel ratios that take CSS pixels
// to them.
export interface ColumnFrame {
  readonly context: CanvasRenderingContext2D
  readonly left: number
  readonly width: number
  readonly horizontal: number
  readonly vertical: number
  // A price's place, in bitmap pixels.
  readonly y: (price: number) => number
  // How tall a rupiah is, in CSS pixels.
  readonly pxPerPrice: number
}

export interface StripColumn {
  // Its name, written at its top.
  readonly title: string
  // Its name on a column too narrow for the whole of it.
  readonly short?: string
  readonly draw: (frame: ColumnFrame) => void
}

// The columns a plot `plot` px wide shows, left to right, and each one's
// width. None: no strip.
export interface StripLayout {
  readonly columns: ReadonlyArray<StripColumn>
  readonly columnPx: number
}

export interface ChartStrip {
  // How much of the plot's width it covers, 0 to 1.
  readonly share: () => number
  // Whether a click or a hover is on it, in any pane.
  readonly covers: (parameter: {
    readonly point?: { readonly x: number } | undefined
  }) => boolean
  // `series`' automatic price fit, to its bars left of the strip only.
  readonly fit: (series: Series) => AutoscaleInfoProvider
  // Call before the chart's data gains a bar: the library scrolls on to a new
  // minute while the latest bar shows, and one under the strip doesn't.
  readonly beforeData: () => void
  // Draws in each column shown, by its place from the left, over all drawn on
  // the prices' pane so far: call it from a view attached after the strip.
  readonly drawOver: (
    target: DrawTarget,
    draw: (index: number, frame: ColumnFrame) => void
  ) => void
  // Its columns' figures changed.
  readonly redraw: () => void
  // Its `layout` may answer otherwise: a column was turned on or off. While a
  // button or a finger holds the chart, that waits until it lets go.
  readonly relayout: () => void
  // Hears each move it makes of the chart to give or take room for columns, in
  // bars, before the chart paints it. Returns the stop.
  readonly onRoom: (heard: (bars: number) => void) => () => void
  // Puts it over everything drawn so far in the panes of `series`, the first
  // of which has the prices. Returns the detach.
  readonly attach: (series: readonly [Series, ...Array<Series>]) => () => void
}

// Lightweight Charts' MismatchDirection.NearestRight, a value its types-only
// import can't give.
const NEAREST_RIGHT = 1

const { titlePx: TITLE_PX } = DAY_PROFILES_LOOK

// The room left of a column's name, and the least right of it.
const TITLE_LEFT_PX = 6
const TITLE_RIGHT_PX = 2

export const makeChartStrip = ({
  chart,
  element,
  layout,
  colors,
}: {
  readonly chart: IChartApi
  readonly element: HTMLElement
  readonly layout: (plot: number) => StripLayout
  readonly colors: {
    readonly ground: string
    readonly edge: string
    readonly text: string
  }
}) =>
  Effect.sync((): ChartStrip => {
    const timeScale = chart.timeScale()
    const font = getComputedStyle(element).fontFamily
    let plot = timeScale.width()
    let shown = layout(plot)
    const px = () => shown.columns.length * shown.columnPx
    const share = () => (plot > 0 ? px() / plot : 0)
    const bars = () => px() / timeScale.options().barSpacing

    // How far past the plot's edge the latest bar rests, in bars, or will once
    // the chart paints: the library takes a scroll up in its next paint, and
    // answers the old position until then. `wanted` is where it was asked to
    // rest, before the limit on panning back.
    let going: number | undefined
    let wanted: number | undefined
    let arrival = 0
    const position = () => going ?? timeScale.scrollPosition()
    const scrollTo = (to: number, asked = to) => {
      going = to
      wanted = asked
      timeScale.scrollToPosition(to, false)
      cancelAnimationFrame(arrival)
      // Asked for after the chart asked for its paint, so it runs after it.
      arrival = requestAnimationFrame(() => {
        going = undefined
        wanted = undefined
      })
    }

    // The latest bar rests as far left of the strip as it would of the price
    // axis. The library's own `rightOffsetPixels` can't hold that: a time axis
    // drag then zooms about the latest bar, however far back the chart is.
    const roomHeard = new Set<(bars: number) => void>()
    const makeRoom = (more: number) => {
      if (more === 0) return
      const by = more / timeScale.options().barSpacing
      scrollTo(position() + by)
      for (const listener of roomHeard) listener(by)
    }
    // The library pans from where the chart was as its drag began and pinches
    // about where the fingers were as they came down, so columns that came or
    // went meanwhile would throw the rest of the gesture off. They wait until
    // no button or finger holds the chart.
    // Decision: a strip's chart is only as wide as the plot left of it
    // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
    const holding = new Set<"button" | "finger">()
    const settle = () => {
      if (holding.size > 0) return
      const before = px()
      shown = layout(plot)
      makeRoom(px() - before)
    }
    const letGo = (by: "button" | "finger") => {
      if (holding.delete(by)) settle()
    }
    // `width` comes from the event: the time scale takes it up after.
    const resized = (width: number) => {
      plot = width
      settle()
    }
    makeRoom(px())
    timeScale.subscribeSizeChange(resized)

    // A zoom about a point under the strip is about the strip's edge, one about
    // a point left of it about that point, and a pan is a pan. So the point a
    // wheel or a pinch gives the library is moved to the edge before it reads
    // it, and it zooms, and scrolls, as ever. A point past the plot is one under
    // the strip: the library takes it for the plot's right edge.
    const placeOf = ({ clientX }: MouseEvent | Touch) =>
      clientX - element.getBoundingClientRect().left
    const past = (x: number) => px() > 0 && x >= plot - px()
    // How far `x` is from the bar the library has at the strip's edge.
    const toEdge = (x: number) => (past(x) ? plot - 1 - px() - x : 0)
    const wheel = (event: WheelEvent) => {
      const by = toEdge(placeOf(event))
      if (by !== 0)
        Object.defineProperty(event, "clientX", { value: event.clientX + by })
    }
    // Its pinch is about the middle of where two fingers come down, or of where
    // two are as a third lifts.
    const pinch = (event: TouchEvent) => {
      const [one, two] = event.touches
      if (one === undefined || two === undefined || event.touches.length > 2)
        return
      const by = toEdge((placeOf(one) + placeOf(two)) / 2)
      if (by === 0) return
      Object.defineProperty(event, "touches", {
        value: [one, two].map(({ identifier, target, clientX, clientY }) => ({
          identifier,
          target,
          clientX: clientX + by,
          clientY,
        })),
      })
    }
    // A time axis drag gives no point: it zooms about the plot's right edge,
    // under the strip, and `moved` keeps the strip's edge in place instead.
    const placed = () => ({
      spacing: timeScale.options().barSpacing,
      offset: timeScale.scrollPosition(),
    })
    // Where the chart was at its last report, and what the library is handling,
    // if anything, so a report is a gesture's and no jump's or refit's: an event
    // whose zoom is about its point, or one whose only zoom is a time axis
    // drag's.
    let seen = placed()
    let handling: "point" | "axis" | undefined
    const handled = () => {
      if (handling === undefined) return
      timeScale.getVisibleLogicalRange()
      handling = undefined
    }
    const handle = (next: "point" | "axis") => {
      // Reports first what no event made.
      handled()
      timeScale.getVisibleLogicalRange()
      seen = placed()
      handling = next
    }
    // The library keeps the first two minutes in its plot however far back a
    // pan goes, a relay gap's empty ones too, so the strip keeps them left of
    // it: `last` is the last bar there, `short` how many it lacks.
    let prices: Series | undefined
    const short = (last: number) =>
      Math.max(0, (prices?.dataByIndex(1, NEAREST_RIGHT) ? 1 : 0) - last)
    // Set during the library's own handling of the gesture, it is applied in
    // the same paint.
    const moved = (range: BarRange | null) => {
      if (range === null) return
      const now = placed()
      if (handling === "axis" && now.spacing !== seen.spacing)
        wanted =
          (wanted ?? seen.offset) + px() / now.spacing - px() / seen.spacing
      else if (handling !== undefined && wanted !== undefined)
        // Its scroll adds to one it hasn't taken up yet.
        wanted += now.offset - seen.offset
      seen = now
      const asked = wanted ?? now.offset
      // The range is where the chart is, not where it is going.
      const last = range.to + asked - now.offset - bars()
      const to = asked + short(last)
      if (Math.abs(to - position()) > 1e-6) scrollTo(to, asked)
      else if (going === undefined) wanted = undefined
    }
    timeScale.subscribeVisibleLogicalRangeChange(moved)
    const covers: ChartStrip["covers"] = ({ point }) =>
      point !== undefined && point.x < plot && past(point.x)
    // A finger holds the chart while it is down, if it came down on it.
    const holds = ({ target }: Touch) =>
      target instanceof Node && element.contains(target)
    const stop = new AbortController()
    const { signal } = stop
    // Before the library's own handlers, which are below the element or, for a
    // drag, the mouse's and a finger's, on the page's root; and after them.
    const before = { passive: true, capture: true, signal }
    const after = { passive: true, signal }
    element.addEventListener(
      "wheel",
      (event) => {
        wheel(event)
        handle("point")
      },
      before
    )
    element.addEventListener("wheel", handled, after)
    // The library drags with the main button alone, whatever others do.
    element.addEventListener(
      "mousedown",
      ({ button }) => {
        if (button === 0) holding.add("button")
      },
      before
    )
    window.addEventListener("mousemove", () => handle("axis"), before)
    window.addEventListener("mousemove", handled, after)
    window.addEventListener(
      "mouseup",
      ({ button }) => {
        if (button === 0) letGo("button")
      },
      after
    )
    element.addEventListener(
      "touchstart",
      (event) => {
        holding.add("finger")
        pinch(event)
      },
      before
    )
    // Fingers move in an event for each part they came down on.
    element.addEventListener(
      "touchmove",
      ({ target }) => {
        const part = Effect.runSync(chartPartOf(chart, target))
        handle(part?._tag === "TimeAxis" ? "axis" : "point")
      },
      before
    )
    window.addEventListener("touchmove", handled, after)
    for (const type of ["touchend", "touchcancel"] as const) {
      element.addEventListener(type, pinch, before)
      window.addEventListener(
        type,
        ({ touches }) => {
          if (![...touches].some(holds)) letGo("finger")
        },
        after
      )
    }

    // A pointer on the strip is at no minute, so the time axis names none.
    let named = true
    const pointed = (parameter: MouseEventParams<Time>) => {
      const next = !covers(parameter)
      if (next === named) return
      named = next
      chart.applyOptions({ crosshair: { vertLine: { labelVisible: next } } })
    }
    chart.subscribeCrosshairMove(pointed)

    // Fills the strip's part of a pane or of the time axis, from `top` CSS px
    // down, and returns its left edge in bitmap pixels.
    const ground = (scope: DrawScope, top = 0) => {
      const { context, bitmapSize, horizontalPixelRatio: h } = scope
      const left = Math.round((plot - px()) * h)
      context.fillStyle = colors.ground
      context.fillRect(
        left,
        Math.ceil(top * scope.verticalPixelRatio),
        bitmapSize.width - left,
        bitmapSize.height
      )
      return left
    }
    const edge = Math.max(1, Math.floor(window.devicePixelRatio))
    // Runs `draw` with the context clipped to each column, from `top` CSS px
    // down, and set to the strip's font.
    const inColumns = (
      { context, bitmapSize, ...ratios }: DrawScope,
      top: number,
      draw: (index: number, left: number) => void
    ) => {
      const { horizontalPixelRatio: h, verticalPixelRatio: v } = ratios
      const start = Math.round((plot - px()) * h)
      shown.columns.forEach((_, index) => {
        const left = start + Math.round(index * shown.columnPx * h)
        context.save()
        context.beginPath()
        context.rect(left, top * v, shown.columnPx * h, bitmapSize.height)
        context.clip()
        context.font = `600 ${11 * v}px ${font}`
        context.textBaseline = "middle"
        context.textAlign = "left"
        draw(index, left)
        context.restore()
      })
    }
    // The same for each column under its title, with the prices' places; for
    // none while `series` has no bar.
    const inRows = (
      scope: DrawScope,
      series: Series,
      draw: (index: number, frame: ColumnFrame) => void
    ) => {
      const scale = Effect.runSync(priceScaleOf(series))
      if (scale === undefined) return
      const { horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      inColumns(scope, TITLE_PX, (index, left) =>
        draw(index, {
          context: scope.context,
          left,
          width: shown.columnPx * h,
          horizontal: h,
          vertical: v,
          y: (price) => scale.y(price) * v,
          pxPerPrice: scale.pxPerPrice,
        })
      )
    }
    const drawColumns = (series: Series) =>
      Effect.runSync(
        topView((target) =>
          target.useBitmapCoordinateSpace((scope) => {
            element.dataset.stripColumns = shown.columns
              .map(({ title }) => title)
              .join(" ")
            element.dataset.stripWidth = String(px())
            if (px() === 0) return
            const { context, bitmapSize } = scope
            const { horizontalPixelRatio: h, verticalPixelRatio: v } = scope
            ground(scope)
            inColumns(scope, 0, (index, left) => {
              const { title, short: brief } = shown.columns[index]!
              context.fillStyle = colors.edge
              context.fillRect(left, 0, edge, bitmapSize.height)
              context.fillStyle = colors.text
              const room = (shown.columnPx - TITLE_LEFT_PX - TITLE_RIGHT_PX) * h
              context.fillText(
                context.measureText(title).width > room
                  ? (brief ?? title)
                  : title,
                left + TITLE_LEFT_PX * h,
                (TITLE_PX / 2) * v
              )
            })
            inRows(scope, series, (index, frame) =>
              shown.columns[index]!.draw(frame)
            )
          })
        )
      )
    const cover = Effect.runSync(
      topView((target) =>
        target.useBitmapCoordinateSpace((scope) => {
          if (px() === 0) return
          const left = ground(scope)
          scope.context.fillStyle = colors.edge
          scope.context.fillRect(left, 0, edge, scope.bitmapSize.height)
        })
      )
    )
    // The times of bars under the strip, below the time axis' own top border.
    // On the layer over the axis' times and under the crosshair's label, which
    // runs on over this when it names a minute beside the strip.
    const coverTimes = Effect.runSync(
      viewOn("normal", (target) =>
        target.useBitmapCoordinateSpace((scope) => {
          if (px() > 0) ground(scope, 1)
        })
      )
    )
    let requestUpdate = () => {}

    return {
      share,
      covers,
      fit: (series) => (original) => {
        const info = original()
        const range = timeScale.getVisibleLogicalRange()
        if (info === null || range === null || px() === 0) return info
        const left = Effect.runSync(leftOfStrip(range, share()))
        let minValue = Number.POSITIVE_INFINITY
        let maxValue = Number.NEGATIVE_INFINITY
        for (let at = Math.floor(left.from); at <= Math.ceil(left.to); at++) {
          const bar = series.dataByIndex(at)
          if (bar === null) continue
          if ("high" in bar) {
            minValue = Math.min(minValue, bar.low)
            maxValue = Math.max(maxValue, bar.high)
          } else if ("value" in bar) {
            // A histogram's bars stand on 0.
            minValue = Math.min(minValue, bar.value, 0)
            maxValue = Math.max(maxValue, bar.value, 0)
          }
        }
        // No bar left of the strip: the axis stays as it is.
        return {
          ...info,
          priceRange: maxValue < minValue ? null : { minValue, maxValue },
        }
      },
      beforeData: () => {
        const follows = position() - bars() > -1
        if (timeScale.options().shiftVisibleRangeOnNewBar !== follows)
          timeScale.applyOptions({ shiftVisibleRangeOnNewBar: follows })
      },
      drawOver: (target, draw) =>
        target.useBitmapCoordinateSpace((scope) => {
          if (px() > 0 && prices !== undefined) inRows(scope, prices, draw)
        }),
      redraw: () => requestUpdate(),
      relayout: () => {
        settle()
        requestUpdate()
      },
      onRoom: (listener) => {
        roomHeard.add(listener)
        return () => void roomHeard.delete(listener)
      },
      attach: (series) => {
        const [first, ...others] = series
        prices = first
        const columns = drawColumns(first)
        // Its hits beat every other drawing's, so the pointer over it is on no
        // bubble.
        const hitTest = (x: number): PrimitiveHoveredItem | null =>
          past(x)
            ? { externalId: "strip", zOrder: "top", cursorStyle: "default" }
            : null
        const strip: ISeriesPrimitive<Time> = {
          attached: (parameter) => {
            requestUpdate = parameter.requestUpdate
          },
          detached: () => {
            requestUpdate = () => {}
          },
          paneViews: () => columns,
          timeAxisPaneViews: () => coverTimes,
          hitTest,
        }
        const covering: ISeriesPrimitive<Time> = {
          paneViews: () => cover,
          hitTest,
        }
        first.attachPrimitive(strip)
        for (const other of others) other.attachPrimitive(covering)
        return () => {
          stop.abort()
          cancelAnimationFrame(arrival)
          timeScale.unsubscribeVisibleLogicalRangeChange(moved)
          timeScale.unsubscribeSizeChange(resized)
          chart.unsubscribeCrosshairMove(pointed)
          first.detachPrimitive(strip)
          for (const other of others) other.detachPrimitive(covering)
        }
      },
    }
  })
