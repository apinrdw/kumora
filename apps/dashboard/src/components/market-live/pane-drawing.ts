// What the candle chart's own drawings share, over Lightweight Charts' types
// only: a view on a layer of its target, and the price axis' arithmetic.
import { Effect } from "effect"
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  PrimitivePaneViewZOrder,
  SeriesType,
  Time,
} from "lightweight-charts"

// The view `draw` fills on `layer` of its target. One series' views on a layer
// draw in the order their primitives were attached.
export const viewOn = (
  layer: PrimitivePaneViewZOrder,
  draw: IPrimitivePaneRenderer["draw"]
) =>
  Effect.sync((): ReadonlyArray<IPrimitivePaneView> => {
    const renderer = { draw }
    return [{ zOrder: () => layer, renderer: () => renderer }]
  })

// The same, over all drawn on its target so far.
export const topView = (draw: IPrimitivePaneRenderer["draw"]) =>
  viewOn("top", draw)

// Where `series`' pane puts every price as it stands, in CSS px: how tall a
// rupiah is, and how far down a price is. Undefined while the chart has no bar.
export const priceScaleOf = (series: ISeriesApi<SeriesType, Time>) =>
  Effect.sync(() => {
    // The price axis is linear, so two prices place every other.
    const zero = series.priceToCoordinate(0)
    const far = series.priceToCoordinate(10_000)
    if (zero === null || far === null) return undefined
    const pxPerPrice = (zero - far) / 10_000
    return { pxPerPrice, y: (price: number) => zero - price * pxPerPrice }
  })
