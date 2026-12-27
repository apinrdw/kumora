// The auctions' indicative price on the candle chart: a dashed line, its price
// on the axis, and its name at the plot's right end. Loaded only with
// chart-canvas.tsx, in the browser.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import {
  LineStyle,
  type ISeriesApi,
  type ISeriesPrimitive,
  type SeriesType,
  type Time,
} from "lightweight-charts"
import { useEffect } from "react"

import { useAuctionIndicative } from "./market-conditions"
import { topView } from "./pane-drawing"

// The chart's candle series, and the share of its plot a strip of columns
// covers.
export interface DrawnCandles {
  readonly series: ISeriesApi<SeriesType, Time>
  readonly covered: () => number
}

const FONT_PX = 11
const PAD_PX = 5

// The line's name, left of the strip. The library would write a line's own
// title over every primitive, the strip included.
// Decision: a strip's chart is only as wide as the plot left of it
// (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
const nameTag = Effect.fnUntraced(function* (
  { series, covered }: DrawnCandles,
  price: number,
  colors: { readonly line: string; readonly text: string }
) {
  const font = getComputedStyle(document.body).fontFamily
  const views = yield* topView((target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const y = series.priceToCoordinate(price)
      if (y === null) return
      const { context, verticalPixelRatio: v } = scope
      context.font = `${FONT_PX * v}px ${font}`
      const pad = PAD_PX * scope.horizontalPixelRatio
      const width = context.measureText("Indicative").width + 2 * pad
      const left = scope.bitmapSize.width * (1 - covered()) - width
      const height = (FONT_PX + 6) * v
      context.fillStyle = colors.line
      context.fillRect(left, y * v - height / 2, width, height)
      context.fillStyle = colors.text
      context.textAlign = "left"
      context.textBaseline = "middle"
      context.fillText("Indicative", left + pad, y * v)
    })
  )
  return { paneViews: () => views } satisfies ISeriesPrimitive<Time>
})

// Draws `code`'s indicative price on `drawn` while an auction has one.
export function useIndicativeLine(drawn: DrawnCandles | null, code: StockCode) {
  const price = useAuctionIndicative(code)?.price
  useEffect(() => {
    if (drawn === null || price === undefined) return
    const css = getComputedStyle(document.documentElement)
    const colors = {
      line: css.getPropertyValue("--semantic-info").trim(),
      text: css.getPropertyValue("--bg-canvas").trim(),
    }
    const line = drawn.series.createPriceLine({
      price,
      color: colors.line,
      lineStyle: LineStyle.Dashed,
      lineWidth: 1,
    })
    const name = Effect.runSync(nameTag(drawn, price, colors))
    drawn.series.attachPrimitive(name)
    return () => {
      drawn.series.removePriceLine(line)
      drawn.series.detachPrimitive(name)
    }
  }, [price, drawn])
}
