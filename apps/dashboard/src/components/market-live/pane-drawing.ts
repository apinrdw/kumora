// What the candle chart's own drawings share, over Lightweight Charts' types
// only: a view over all else on its target, and the price axis' arithmetic.
import { Effect } from "effect"
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  SeriesType,
  Time,
} from "lightweight-charts"

// The view `draw` fills over all drawn on its target so far. Those on one
// target draw in the order their primitives were attached.
export const topView = (draw: IPrimitivePaneRenderer["draw"]) =>
  Effect.sync((): ReadonlyArray<IPrimitivePaneView> => {
    const renderer = { draw }
    return [{ zOrder: () => "top", renderer: () => renderer }]
  })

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
