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
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  MouseEventParams,
  PrimitiveHoveredItem,
  SeriesType,
  Time,
} from "lightweight-charts"

import { leftOfStrip, type BarRange } from "@/lib/chart-nav"

type Series = ISeriesApi<SeriesType, Time>

// Where a column draws: `context` in bitmap pixels, already clipped to the
// column under its title, `left` and `width` its box, and the pixel ratios
// that take CSS pixels to them.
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
  // Its columns' figures changed.
  readonly redraw: () => void
  // Its `layout` may answer otherwise: a column was turned on or off.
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

// The strip of columns' names, above their rows.
const TITLE_PX = 18

// The room left of a column's name, and the least right of it.
const TITLE_LEFT_PX = 6
const TITLE_RIGHT_PX = 2

// How far a pressed pointer goes, across and down together, before Lightweight
// Charts 5.2.1 takes it for a drag.
const DRAG_PX = 5

// The band `draw` fills on the target, over all else on it.
const topView = (
  draw: IPrimitivePaneRenderer["draw"]
): ReadonlyArray<IPrimitivePaneView> => {
  const renderer = { draw }
  return [{ zOrder: () => "top", renderer: () => renderer }]
}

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
    // answers the old position until then.
    let going: number | undefined
    let arrival = 0
    const position = () => going ?? timeScale.scrollPosition()
    const scrollTo = (to: number) => {
      going = to
      timeScale.scrollToPosition(to, false)
      cancelAnimationFrame(arrival)
      // Asked for after the chart asked for its paint, so it runs after it.
      arrival = requestAnimationFrame(() => {
        going = undefined
      })
    }

    // The library pans from where the chart was as its drag began, so the drag's
    // next step would undo the room a column's toggle, worked from the keyboard,
    // made since. Such a drag is over: its other steps don't reach the library,
    // and the next press pans again.
    let pressed: { readonly x: number; readonly y: number } | undefined
    let dragging = false
    let over = false
    const dragged = ({ clientX, clientY }: PointerEvent) => {
      if (pressed === undefined) return
      const far = Math.abs(clientX - pressed.x) + Math.abs(clientY - pressed.y)
      if (far >= DRAG_PX) dragging = true
    }
    const step = (event: Event) => {
      if (over) event.stopPropagation()
    }

    // The latest bar rests as far left of the strip as it would of the price
    // axis. The library's own `rightOffsetPixels` can't hold that: a time axis
    // drag then zooms about the latest bar, however far back the chart is.
    const roomHeard = new Set<(bars: number) => void>()
    const makeRoom = (more: number) => {
      if (more === 0) return
      over ||= dragging
      const by = more / timeScale.options().barSpacing
      scrollTo(position() + by)
      for (const listener of roomHeard) listener(by)
    }
    // `width` comes from the event: the time scale takes it up after.
    const resized = (width: number) => {
      const before = px()
      plot = width
      shown = layout(plot)
      makeRoom(px() - before)
    }
    makeRoom(px())
    timeScale.subscribeSizeChange(resized)

    // The library zooms about the plot's right edge on a time axis drag, and
    // about the pointer on a wheel. From a gesture that would zoom about a bar
    // under the strip, `held` keeps the strip's edge where it is instead: how
    // far past it the latest bar rests, in bars.
    let held: number | undefined
    let letGo = 0
    const hold = () => {
      cancelAnimationFrame(letGo)
      held ??= position() - bars()
    }
    const release = () => {
      cancelAnimationFrame(letGo)
      held = undefined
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
      if (range === null || px() === 0) return
      const at = position()
      // The range is where the chart is, not where it is going.
      const last =
        Effect.runSync(leftOfStrip(range, share())).to +
        at -
        timeScale.scrollPosition()
      const to = held === undefined ? at + short(last) : held + bars()
      if (Math.abs(to - at) > 1e-6) scrollTo(to)
    }
    timeScale.subscribeVisibleLogicalRangeChange(moved)
    const place = (event: MouseEvent) => {
      const box = element.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const under = (x: number) => px() > 0 && x >= plot - px() && x < plot
    const covers: ChartStrip["covers"] = ({ point }) =>
      point !== undefined && under(point.x)
    const lift = () => {
      release()
      pressed = undefined
      dragging = false
      over = false
    }
    const press = (event: PointerEvent) => {
      lift()
      const { x, y } = place(event)
      if (event.button !== 0 || x >= plot) return
      if (y < element.clientHeight - timeScale.height())
        pressed = { x: event.clientX, y: event.clientY }
      else if (px() > 0) hold()
    }
    const wheel = (event: WheelEvent) => {
      if (event.deltaX === 0 && under(place(event).x)) hold()
      else release()
    }
    // After the chart's own wheel handler, below the element, asked for its
    // paint: this frame callback runs after that paint.
    const wheeled = () => {
      cancelAnimationFrame(letGo)
      letGo = requestAnimationFrame(release)
    }
    const heard = new AbortController()
    const capturing = { passive: true, capture: true, signal: heard.signal }
    element.addEventListener("wheel", wheel, capturing)
    element.addEventListener("wheel", wheeled, {
      passive: true,
      signal: heard.signal,
    })
    element.addEventListener("pointerdown", press, capturing)
    window.addEventListener("pointermove", dragged, capturing)
    // The library hears a drag's steps on the page's root.
    window.addEventListener("mousemove", step, capturing)
    window.addEventListener("touchmove", step, capturing)
    window.addEventListener("pointerup", lift, capturing)
    window.addEventListener("pointercancel", lift, capturing)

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
    const ground = (
      scope: Parameters<
        Parameters<
          Parameters<
            IPrimitivePaneRenderer["draw"]
          >[0]["useBitmapCoordinateSpace"]
        >[0]
      >[0],
      top = 0
    ) => {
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
    const drawColumns = (series: Series) =>
      topView((target) =>
        target.useBitmapCoordinateSpace((scope) => {
          element.dataset.stripColumns = shown.columns
            .map(({ title }) => title)
            .join(" ")
          element.dataset.stripWidth = String(px())
          if (px() === 0) return
          const { context, bitmapSize } = scope
          const { horizontalPixelRatio: h, verticalPixelRatio: v } = scope
          const start = ground(scope)
          const at = (price: number) => series.priceToCoordinate(price)
          // The price axis is linear, so two prices place every other.
          const [zero, far] = [at(0), at(10_000)]
          const pxPerPrice = ((zero ?? 0) - (far ?? 0)) / 10_000
          shown.columns.forEach((column, index) => {
            const left = start + Math.round(index * shown.columnPx * h)
            context.fillStyle = colors.edge
            context.fillRect(left, 0, edge, bitmapSize.height)
            context.save()
            context.beginPath()
            context.rect(left, 0, shown.columnPx * h, bitmapSize.height)
            context.clip()
            context.font = `600 ${11 * v}px ${font}`
            context.textBaseline = "middle"
            context.textAlign = "left"
            context.fillStyle = colors.text
            const room = (shown.columnPx - TITLE_LEFT_PX - TITLE_RIGHT_PX) * h
            const title =
              context.measureText(column.title).width > room
                ? (column.short ?? column.title)
                : column.title
            context.fillText(
              title,
              left + TITLE_LEFT_PX * h,
              (TITLE_PX / 2) * v
            )
            // No prices yet: the chart has no bar.
            if (zero !== null && far !== null) {
              context.beginPath()
              context.rect(
                left,
                TITLE_PX * v,
                shown.columnPx * h,
                bitmapSize.height
              )
              context.clip()
              column.draw({
                context,
                left,
                width: shown.columnPx * h,
                horizontal: h,
                vertical: v,
                y: (price) => (zero - price * pxPerPrice) * v,
                pxPerPrice,
              })
            }
            context.restore()
          })
        })
      )
    const cover = topView((target) =>
      target.useBitmapCoordinateSpace((scope) => {
        if (px() === 0) return
        const left = ground(scope)
        scope.context.fillStyle = colors.edge
        scope.context.fillRect(left, 0, edge, scope.bitmapSize.height)
      })
    )
    // The times of bars under the strip, below the time axis' own top border.
    const coverTimes = topView((target) =>
      target.useBitmapCoordinateSpace((scope) => {
        if (px() > 0) ground(scope, 1)
      })
    )
    let requestUpdate = () => {}

    return {
      share,
      covers,
      fit: (series) => (original) => {
        const info = original()
        const range = timeScale.getVisibleLogicalRange()
        if (info === null || range === null || px() === 0) return info
        const seen = Effect.runSync(leftOfStrip(range, share()))
        let minValue = Number.POSITIVE_INFINITY
        let maxValue = Number.NEGATIVE_INFINITY
        for (let at = Math.floor(seen.from); at <= Math.ceil(seen.to); at++) {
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
      redraw: () => requestUpdate(),
      relayout: () => {
        resized(plot)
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
          under(x)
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
          heard.abort()
          release()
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
