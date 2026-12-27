// The day profiles' figures in words (spec apinrdw/kumora#1210, "Header"): the
// candle chart's header line, and the same for a screen reader.
import { Effect } from "effect"

import type { DayFigures } from "./day-profiles"
import { lots, NONE, price } from "./format"

// The value area's two prices, or its only one.
const areaText = Effect.fnUntraced(function* (
  { low, high }: DayFigures,
  between: string
) {
  const from = yield* price(low)
  return low === high ? from : `${from}${between}${yield* price(high)}`
})

// The header line's parts. Undefined figures: the day has no lots yet.
export const dayFiguresLine = Effect.fnUntraced(function* (
  figures: DayFigures | undefined
) {
  return [
    `Day ${yield* lots(figures?.lots ?? 0)} lots`,
    `POC ${figures === undefined ? NONE : yield* price(figures.poc)}`,
    `Value area ${figures === undefined ? NONE : yield* areaText(figures, "–")}`,
  ]
})

export const dayFiguresSummary = Effect.fnUntraced(function* (
  figures: DayFigures | undefined
) {
  if (figures === undefined) return "Day so far: no lots"
  return `Day so far: ${yield* lots(figures.lots)} lots, POC ${yield* price(figures.poc)}, value area ${yield* areaText(figures, " to ")}`
})
