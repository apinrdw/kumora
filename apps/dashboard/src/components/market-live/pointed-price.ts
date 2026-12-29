// The price the pointer is on in the candle chart, over the candles or the day
// profiles' columns, and the light band across both at its row (spec
// apinrdw/kumora#1210, "Header"). Loaded only with chart-canvas.tsx, in the
// browser.
import { Effect } from "effect"
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  MouseEventParams,
  SeriesType,
  Time,
} from "lightweight-charts"

import { drawnRowAt, ticksPerRow } from "@/lib/day-profiles"
import { snapToTick } from "@/lib/price-axis"

import { priceScaleOf, topView } from "./pane-drawing"

// Draws the band on `series` while `shown` says so, and tells `pointed` the
// price it is at, none once the pointer leaves the series' pane, until the
// returned detach. `over` draws on the band, at the price last told. Attach it
// after all it lies over. `marks` takes the price as data-pointed-price, for
// the page e2e.
export const attachPointedPrice = ({
  chart,
  series,
  shown,
  pointed,
  over,
  color,
  marks,
}: {
  readonly chart: IChartApi
  readonly series: ISeriesApi<SeriesType, Time>
  readonly shown: () => boolean
  readonly pointed: (price: number | undefined) => void
  readonly over: IPrimitivePaneRenderer["draw"]
  readonly color: string
  readonly marks: HTMLElement
}) =>
  Effect.sync(() => {
    // The pointer's place, in CSS px down the pane.
    let y: number | undefined
    // On the columns too, unlike picking a minute or an object.
    // Decision: a strip's chart is only as wide as the plot left of it
    // (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
    const moved = ({
      point,
      paneIndex,
      sourceEvent,
    }: MouseEventParams<Time>) => {
      if (point === undefined) y = undefined
      // The library also reports the crosshair the footprint chart's pointer
      // sets here, with no event, each time this chart's data changes.
      else if (sourceEvent !== undefined)
        y = paneIndex === series.getPane().paneIndex() ? point.y : undefined
    }
    chart.subscribeCrosshairMove(moved)

    const priceAt = () => {
      const value =
        y === undefined || !shown() ? null : series.coordinateToPrice(y)
      const price = value === null ? 0 : Effect.runSync(snapToTick(value))
      return price > 0 ? price : undefined
    }
    let told: number | undefined
    const views = Effect.runSync(
      topView((target) => {
        // Read on each paint, not on each move: a new fit of the price axis
        // puts another price under a pointer that rests. A pointer's move
        // paints the library's top layer alone, and this with it.
        const price = priceAt()
        if (price !== told) {
          told = price
          marks.dataset.pointedPrice = String(price ?? "")
          pointed(price)
        }
        const scale = Effect.runSync(priceScaleOf(series))
        if (price === undefined || scale === undefined) return
        const { bottom, top } = Effect.runSync(
          Effect.flatMap(ticksPerRow(scale.pxPerPrice), (ticks) =>
            drawnRowAt(price, ticks)
          )
        )
        target.useBitmapCoordinateSpace(
          ({ context, bitmapSize, verticalPixelRatio: v }) => {
            const edge = (at: number) => Math.round(scale.y(at) * v)
            context.fillStyle = color
            context.fillRect(
              0,
              edge(top),
              bitmapSize.width,
              Math.max(1, edge(bottom) - edge(top))
            )
          }
        )
        over(target)
      })
    )
    const band: ISeriesPrimitive<Time> = { paneViews: () => views }
    series.attachPrimitive(band)
    return () => {
      chart.unsubscribeCrosshairMove(moved)
      series.detachPrimitive(band)
    }
  })
