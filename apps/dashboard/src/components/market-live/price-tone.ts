import { Effect } from "effect"

// A level's price against the previous close: up green, down red, and
// yellow at it, as IDX broker apps colour a book; neutral with no close. One
// rule for the selected code's book and Market Ocean's watchlist books.
export const priceTone = (price: number, previousClose: number | undefined) =>
  Effect.sync(() =>
    previousClose === undefined
      ? "text-neutral"
      : price === previousClose
        ? "text-warning"
        : price > previousClose
          ? "text-up"
          : "text-down"
  )
