// The day profiles' figures in words (spec apinrdw/kumora#1210, "Header"): the
// candle chart's header line, and the same for a screen reader.
import { Effect } from "effect"

import type { DayFigures, PointedFigures, ProfileColumn } from "./day-profiles"
import type { HeaderLine } from "./footprint-header"
import { direction, lots, NONE, price, signed } from "./format"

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
    `Most TPOs ${figures?.mostTpos ?? NONE}`,
  ]
})

// The same line's parts while the viewer points at a price: its figures in
// each of `columns`, those that show.
export const pointedLine = Effect.fnUntraced(function* (
  { price: at, traded }: PointedFigures,
  columns: ReadonlyArray<ProfileColumn>
) {
  const named: HeaderLine = [{ text: `At ${yield* price(at)}`, tone: "flat" }]
  if (traded === undefined)
    return [
      ...named,
      { text: "No trades at this price", tone: "flat" as const },
    ]
  const { delta } = traded
  const parts: Record<ProfileColumn, HeaderLine> = {
    volume: [{ text: `Vol ${yield* lots(traded.lots)}`, tone: "flat" }],
    delta: [
      { text: `Buy ${yield* lots(traded.buy)}`, tone: "up" },
      { text: `Sell ${yield* lots(traded.sell)}`, tone: "down" },
      { text: `Δ ${yield* signed(delta)}`, tone: yield* direction(delta) },
    ],
    tpo: [{ text: `TPO ${traded.tpos}`, tone: "flat" }],
  }
  return [...named, ...columns.flatMap((column) => parts[column])]
})

export const dayFiguresSummary = Effect.fnUntraced(function* (
  figures: DayFigures | undefined
) {
  if (figures === undefined) return "Day so far: no lots"
  return `Day so far: ${yield* lots(figures.lots)} lots, POC ${yield* price(figures.poc)}, value area ${yield* areaText(figures, " to ")}, most TPOs ${figures.mostTpos}`
})
