// The adjustment factors of a corporate action (spec apinrdw/kumora#1113,
// "Factor rules"): the one from Stockbit's terms, and the close-derived one,
// the exchange's previous close on the ex-date over the cum close, which an
// admin may apply to a held action instead.
import { Option } from "effect"

export type FactorTerms =
  | {
      readonly kind: "split" | "reverse_split"
      readonly oldShares: number
      readonly newShares: number
    }
  | {
      readonly kind: "rights_issue"
      readonly oldShares: number
      readonly newShares: number
      readonly exercisePrice: number
    }

// A split's or reverse split's old shares over its new. A rights issue's
// TERP over its cum close, 1 when the exercise price is at or above the cum
// close, and none without a cum close.
export const termsFactor = (
  terms: FactorTerms,
  cumClose: Option.Option<number>
): Option.Option<number> => {
  if (terms.kind !== "rights_issue")
    return Option.some(terms.oldShares / terms.newShares)
  const { oldShares, newShares, exercisePrice } = terms
  return Option.map(cumClose, (cum) =>
    exercisePrice >= cum
      ? 1
      : (cum * oldShares + exercisePrice * newShares) /
        (oldShares + newShares) /
        cum
  )
}

export const closeFactor = (
  previousClose: Option.Option<number>,
  cumClose: Option.Option<number>
): Option.Option<number> =>
  Option.zipWith(previousClose, cumClose, (previous, cum) => previous / cum)
