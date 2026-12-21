// What a book shows of a code beside its Day state (spec apinrdw/kumora#974,
// "Figures"): its regular-board totals for the trading day so far, summed
// over every trade its candles hold, the ones inside their merge window
// included, so they equal the sums of the candles a viewer holds. Value is in
// rupiah, volume in lots. Buy value and sell value are the value of the
// trades whose aggressor side is buy and sell; a trade with no side, such as
// an auction match, adds to neither. Baseline volume is the code's mean
// regular-board lots up to the minute the message was sent over its recorded
// days before today, absent while it has no baseline or none by then. The
// books read VWAP, Net flow and Relative volume from them.
import { Schema } from "effect"

import { StockCode } from "./codes.ts"

// Decision: book figures count the trades still inside their merge window
// (packages/relay/docs/adr/0030-book-figures-count-the-trades-still-inside-their-merge-window.md)
export const BookFigures = Schema.Struct({
  code: StockCode,
  value: Schema.Finite,
  volume: Schema.Finite,
  buyValue: Schema.Finite,
  sellValue: Schema.Finite,
  // Decision: today's volume baselines fold at most 40 recorded days, once a day
  // (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
  baselineVolume: Schema.optionalKey(Schema.Finite),
})
export type BookFigures = typeof BookFigures.Type

// Every code's Volume baseline at the minute the message was sent, in lots,
// by code: each code with a baseline and lots by then, whatever each viewer
// selected or watches. A Breadth list reads each row's Relative volume from
// it against the flow's volume.
// Decision: every viewer gets every code's baseline volume once a minute
// (packages/relay/docs/adr/0036-every-viewer-gets-every-code-s-baseline-volume-once-a-minute.md)
export const BaselineVolumes = Schema.Record(StockCode, Schema.Finite)
