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

import { priceScaleOf, topView } from "./pane-drawing"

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

const { titlePx: TITLE_PX } = DAY_PROFILES_LOOK

// The room left of a column's name, and the least right of it.
const TITLE_LEFT_PX = 6
const TITLE_RIGHT_PX = 2

// How far a pressed pointer goes, across and down together, before Lightweight
// Charts 5.2.1 takes it for a drag.
const DRAG_PX = 5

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

    // The library pans from where the chart was as its drag began, so the drag's
    // next step would undo the room a column's toggle, worked meanwhile, made
    // since. Such a drag is over: its other steps don't reach the library, and
    // the next press pans again. A drag is told by the mouse and touch events
    // the library reads: a browser can cancel a finger's pointer events early.
    let pressed: { readonly x: number; readonly y: number } | undefined
    let dragging = false
    let over = false
    const dragged = ({ clientX, clientY }: MouseEvent | Touch) => {
      if (pressed === undefined) return
      const far = Math.abs(clientX - pressed.x) + Math.abs(clientY - pressed.y)
      if (far >= DRAG_PX) dragging = true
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

    // A zoom about a point under the strip is about the strip's edge, one about
    // a point left of it about that point, and a pan is a pan. So the point a
    // wheel or a pinch gives the library is moved to the edge before it reads
    // it, and it zooms, and scrolls, as ever.
    const place = (event: MouseEvent | Touch) => {
      const box = element.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const under = (x: number) => px() > 0 && x >= plot - px() && x < plot
    // How far `x` is from the bar the library has at the strip's edge.
    const toEdge = (x: number) => (under(x) ? plot - 1 - px() - x : 0)
    const wheel = (event: WheelEvent) => {
      const by = toEdge(place(event).x)
      if (by !== 0)
        Object.defineProperty(event, "clientX", { value: event.clientX + by })
    }
    // Its pinch is about the middle of where two fingers come down, or of where
    // two are as a third lifts.
    const pinch = (event: TouchEvent) => {
      const [one, two] = event.touches
      if (one === undefined || two === undefined || event.touches.length > 2)
        return
      const by = toEdge((place(one).x + place(two).x) / 2)
      if (by === 0) return
      Object.defineProperty(event, "touches", {
        value: [one, two].map(({ clientX, clientY }) => ({
          clientX: clientX + by,
          clientY,
        })),
      })
    }
    // A time axis drag reads no point: it zooms about the plot's right edge,
    // under the strip, and `moved` keeps the strip's edge in place instead.
    let stretching = false
    const placed = () => ({
      spacing: timeScale.options().barSpacing,
      offset: timeScale.scrollPosition(),
    })
    // Where the chart was at its last report, and whether the library is
    // handling an event, so a report is a gesture's and no jump's or refit's.
    let seen = placed()
    let handling = false
    const handled = () => {
      if (!handling) return
      timeScale.getVisibleLogicalRange()
      handling = false
    }
    const handle = () => {
      // Reports first what no event made.
      handled()
      timeScale.getVisibleLogicalRange()
      seen = placed()
      handling = true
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
      if (handling && stretching)
        wanted =
          (wanted ?? seen.offset) + px() / now.spacing - px() / seen.spacing
      else if (handling && wanted !== undefined)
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
      point !== undefined && under(point.x)
    const lift = () => {
      pressed = undefined
      dragging = false
      over = false
      stretching = false
    }
    const press = (at: MouseEvent | Touch) => {
      lift()
      const { x, y } = place(at)
      if (x >= plot) return
      if (y >= element.clientHeight - timeScale.height()) stretching = true
      else pressed = { x: at.clientX, y: at.clientY }
    }
    const step = (event: MouseEvent | TouchEvent) => {
      const at = "touches" in event ? event.touches[0] : event
      if (at !== undefined) dragged(at)
      if (over) {
        // The browser would scroll the page by a finger no one else hears.
        if (event.cancelable) event.preventDefault()
        event.stopPropagation()
      } else handle()
    }
    const stop = new AbortController()
    const { signal } = stop
    // Before the chart's own handlers, below the element or, for a mouse's
    // drag, on the page's root, and after them.
    const before = { passive: true, capture: true, signal }
    const holding = { passive: false, capture: true, signal }
    const after = { passive: true, signal }
    element.addEventListener(
      "wheel",
      (event) => {
        wheel(event)
        handle()
      },
      before
    )
    element.addEventListener("wheel", handled, after)
    element.addEventListener(
      "mousedown",
      (event) => {
        if (event.button === 0) press(event)
      },
      before
    )
    window.addEventListener("mousemove", step, holding)
    window.addEventListener("mousemove", handled, after)
    window.addEventListener("mouseup", lift, before)
    element.addEventListener(
      "touchstart",
      (event) => {
        const [first] = event.touches
        if (first !== undefined && event.touches.length === 1) press(first)
        pinch(event)
      },
      before
    )
    element.addEventListener("touchmove", step, holding)
    window.addEventListener("touchmove", handled, after)
    for (const type of ["touchend", "touchcancel"] as const)
      element.addEventListener(
        type,
        (event) => {
          if (event.touches.length === 0) lift()
          pinch(event)
        },
        before
      )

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
            const start = ground(scope)
            const scale = Effect.runSync(priceScaleOf(series))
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
              if (scale !== undefined) {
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
                  y: (price) => scale.y(price) * v,
                  pxPerPrice: scale.pxPerPrice,
                })
              }
              context.restore()
            })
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
    const coverTimes = Effect.runSync(
      topView((target) =>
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
