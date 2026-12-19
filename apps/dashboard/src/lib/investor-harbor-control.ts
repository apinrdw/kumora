// Investor Harbor's Control bar (spec apinrdw/kumora#1053, "Control bar"): a
// stock focus's listed shares split by its ≥1% holders, derived from its view
// with no data of its own.
import { Effect } from "effect"

import { REPORT_THRESHOLD } from "@/domain/holdings"

import {
  type BandHolder,
  type FocusView,
  largestOf,
  underOneOf,
} from "./investor-harbor"
import type { MapOwner } from "./investor-harbor-owners"

// The 5% band's threshold, % × 100.
export const FIVE_PERCENT = REPORT_THRESHOLD.daily * 100
// The holders at 5% or more the bar draws a segment each: about 20 can be.
// Any after them share one, as the stock page's ownership bar's do.
//
// Decision: a page renders a list of stored rows through BoundedRows
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const SEGMENTS = 100

export type ControlSegment =
  | { readonly kind: "holder"; readonly holder: BandHolder }
  | {
      // The rest of the 1% to 5% band, or the holders at 5% or more past
      // `SEGMENTS`.
      readonly kind: "rest" | "more"
      readonly holders: number
      readonly hundredths: number
    }
  | { readonly kind: "under"; readonly hundredths: number }

export interface ControlBar {
  // Each holder at 5% or more, whatever its band, and any other of the 5%
  // band, most first, up to `SEGMENTS`, and the more past them; then the
  // rest of the 1% to 5% band; then Under 1%.
  // None is of 0%, which would draw nothing, and they sum to 100%.
  readonly segments: ReadonlyArray<ControlSegment>
  // The ≥1% holders' total, × 100.
  readonly heldHundredths: number
  // What no ≥1% holder holds, × 100 (`underOneOf`).
  readonly underHundredths: number
  // The holder of the most, the first in its bands' order on a tie.
  readonly largest: BandHolder
  // Who the register report says the largest holder is held for, in the
  // report's order; none when it names none, or there is no report.
  readonly owners: ReadonlyArray<MapOwner>
  // Whether the register report names the largest holder itself an ultimate
  // beneficial owner.
  readonly ownsItself: boolean
}

export const segmentHundredths = (segment: ControlSegment) =>
  Effect.succeed(
    segment.kind === "holder"
      ? segment.holder.percentageHundredths
      : segment.hundredths
  )

// A stock focus's Control bar; undefined with no ≥1% holder.
export const controlBarOf = Effect.fnUntraced(function* (focus: FocusView) {
  const largest = yield* largestOf(focus.bands)
  if (largest === undefined) return undefined
  const holders = focus.bands.flatMap((band) => band.holders)
  const underHundredths = yield* underOneOf(focus.bands)
  const inRest = ({ band, percentageHundredths }: BandHolder) =>
    band === "1%" && percentageHundredths < FIVE_PERCENT
  const big = holders
    .filter((holder) => !inRest(holder))
    .sort((a, b) => b.percentageHundredths - a.percentageHundredths)
  const rest = holders.filter(inRest)
  const sum = (of: ReadonlyArray<BandHolder>) =>
    of.reduce((total, holder) => total + holder.percentageHundredths, 0)
  return {
    segments: (
      [
        ...big
          .slice(0, SEGMENTS)
          .map((holder) => ({ kind: "holder" as const, holder })),
        {
          kind: "more" as const,
          holders: Math.max(0, big.length - SEGMENTS),
          hundredths: sum(big.slice(SEGMENTS)),
        },
        { kind: "rest" as const, holders: rest.length, hundredths: sum(rest) },
        { kind: "under" as const, hundredths: underHundredths },
      ] satisfies ReadonlyArray<ControlSegment>
    ).filter((segment) =>
      segment.kind === "holder"
        ? segment.holder.percentageHundredths > 0
        : segment.hundredths > 0
    ),
    heldHundredths: sum(holders),
    underHundredths,
    largest,
    owners: (focus.owners?.owners ?? []).filter(({ rows }) =>
      rows.some(({ through }) => through?.key === largest.holder)
    ),
    ownsItself: (focus.owners?.owners ?? []).some(
      ({ key }) => key === largest.holder
    ),
  } satisfies ControlBar as ControlBar
})
