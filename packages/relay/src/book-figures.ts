// What a book shows of a code beside its Day state (spec apinrdw/kumora#974,
// "Figures"): its regular-board totals for the trading day so far, summed
// over every trade its candles hold, the ones inside their merge window
// included, so they equal the sums of the candles a viewer holds. Value is in
// rupiah, volume in lots. Buy value and sell value are the value of the
// trades whose aggressor side is buy and sell; a trade with no side, such as
// an auction match, adds to neither. The books read VWAP and Net flow from
// them.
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
})
export type BookFigures = typeof BookFigures.Type
