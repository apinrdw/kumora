// The adjustment factors of a corporate action (spec apinrdw/kumora#1113,
// "Factor rules"): the one from Stockbit's terms, which the parse checks and
// applies, and the close-derived one, the exchange's previous close on the
// ex-date over the cum close, which an admin may apply to a held action
// instead.
import { Effect, Option } from "effect"

import type { CorporateActionKind } from "./action.ts"

// A corporate action's kind and ratio, and a rights issue's exercise price:
// none for any other kind.
export interface FactorTerms {
  readonly kind: typeof CorporateActionKind.Type
  readonly oldShares: number
  readonly newShares: number
  readonly exercisePrice: number | null
}

// A split's or reverse split's old shares over its new, which take their
// place. Bonus shares come on top, so theirs is the old over the old and new
// together. A rights issue's TERP over its cum close, 1 when the exercise
// price is at or above the cum close, and none without a cum close.
export const termsFactor = (
  { kind, oldShares, newShares, exercisePrice }: FactorTerms,
  cumClose: Option.Option<number>
): Effect.Effect<Option.Option<number>> =>
  Effect.sync(() =>
    exercisePrice === null
      ? Option.some(
          oldShares / (kind === "bonus" ? oldShares + newShares : newShares)
        )
      : Option.map(cumClose, (cum) =>
          exercisePrice >= cum
            ? 1
            : (cum * oldShares + exercisePrice * newShares) /
              (oldShares + newShares) /
              cum
        )
  )

export const closeFactor = (
  previousClose: Option.Option<number>,
  cumClose: Option.Option<number>
): Effect.Effect<Option.Option<number>> =>
  Effect.sync(() =>
    Option.zipWith(previousClose, cumClose, (previous, cum) => previous / cum)
  )
