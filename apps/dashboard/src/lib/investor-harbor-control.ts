// Investor Harbor's Control bar (spec apinrdw/kumora#1053, "Control bar"): a
// stock focus's listed shares split by its ≥1% holders, derived from its view
// with no data of its own.
import { Effect } from "effect"

import type { BandHolder, FocusView } from "./investor-harbor"
import type { MapOwner } from "./investor-harbor-owners"

const FIVE_PERCENT = 500
const ALL = 10_000

export type ControlSegment =
  | { readonly kind: "holder"; readonly holder: BandHolder }
  | {
      readonly kind: "rest"
      readonly holders: number
      readonly hundredths: number
    }
  | { readonly kind: "under"; readonly hundredths: number }

export interface ControlBar {
  // Each holder at 5% or more, whatever its band, and any other of the 5%
  // band, most first; then the rest
  // of the 1% to 5% band, when it has any; then Under 1%. They sum to 100%.
  readonly segments: ReadonlyArray<ControlSegment>
  // The ≥1% holders' total, × 100.
  readonly heldHundredths: number
  // The holder of the most, the first in its bands' order on a tie.
  readonly largest: BandHolder
  // Who the register report says the largest holder is held for, in the
  // report's order; none when it names none, or there is no report.
  readonly owners: ReadonlyArray<MapOwner>
}

export const segmentHundredths = (segment: ControlSegment) =>
  Effect.succeed(
    segment.kind === "holder"
      ? segment.holder.percentageHundredths
      : segment.hundredths
  )

// A stock focus's Control bar; undefined with no ≥1% holder.
export const controlBarOf = (focus: FocusView) =>
  Effect.sync((): ControlBar | undefined => {
    const holders = focus.bands.flatMap((band) => band.holders)
    const largest = holders.reduce<BandHolder | undefined>(
      (most, holder) =>
        most === undefined ||
        holder.percentageHundredths > most.percentageHundredths
          ? holder
          : most,
      undefined
    )
    if (largest === undefined) return undefined
    const inRest = ({ band, percentageHundredths }: BandHolder) =>
      band === "1%" && percentageHundredths < FIVE_PERCENT
    const big = holders
      .filter((holder) => !inRest(holder))
      .sort((a, b) => b.percentageHundredths - a.percentageHundredths)
    const rest = holders.filter(inRest)
    const sum = (of: ReadonlyArray<BandHolder>) =>
      of.reduce((total, holder) => total + holder.percentageHundredths, 0)
    const heldHundredths = sum(holders)
    return {
      segments: [
        ...big.map((holder) => ({ kind: "holder" as const, holder })),
        ...(rest.length === 0
          ? []
          : [
              {
                kind: "rest" as const,
                holders: rest.length,
                hundredths: sum(rest),
              },
            ]),
        // The reports overlap at times, so ≥1% holders may claim over 100%.
        { kind: "under", hundredths: Math.max(0, ALL - heldHundredths) },
      ],
      heldHundredths,
      largest,
      owners: (focus.owners?.owners ?? []).filter(({ rows }) =>
        rows.some(({ through }) => through?.key === largest.holder)
      ),
    }
  })
