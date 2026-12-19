// Investor Harbor's Control bar (spec apinrdw/kumora#1053, "Control bar"): a
// stock focus's listed shares split by its ≥1% holders, derived from its view
// with no data of its own.
import { Effect } from "effect"

import { REPORT_THRESHOLD } from "@/domain/holdings"

import {
  ALL_SHARES,
  type BandHolder,
  type Coverage,
  coverageOf,
  type FocusView,
  largestOf,
} from "./investor-harbor"
import type { Band } from "./investor-harbor-graph"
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
  | {
      // What the bands leave: Under 1%, or not broken down below 5% when
      // only the 5% band is read.
      readonly kind: "left"
      readonly from: Band
      readonly hundredths: number
    }

export interface ControlBar {
  // Each holder at 5% or more, whatever its band, and any other of the 5%
  // band, most first, up to `SEGMENTS`, and the more past them; then the
  // rest of the 1% to 5% band; then what the bands leave, unless they sum
  // past 100%. None is of 0%, which would draw nothing, and they sum to
  // `trackHundredths`.
  readonly segments: ReadonlyArray<ControlSegment>
  readonly coverage: Coverage
  // What the track's end stands for, × 100: all listed shares, or the
  // bands' stakes summed past them, so each segment is drawn at its figure.
  readonly trackHundredths: number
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
  const coverage = yield* coverageOf(focus.bands)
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
        ...(coverage.kind === "left"
          ? [
              {
                kind: "left" as const,
                from: coverage.from,
                hundredths: coverage.leftHundredths,
              },
            ]
          : []),
      ] satisfies ReadonlyArray<ControlSegment>
    ).filter((segment) =>
      segment.kind === "holder"
        ? segment.holder.percentageHundredths > 0
        : segment.hundredths > 0
    ),
    coverage,
    trackHundredths: Math.max(ALL_SHARES, coverage.heldHundredths),
    largest,
    owners: (focus.owners?.owners ?? []).filter(({ rows }) =>
      rows.some(({ through }) => through?.key === largest.holder)
    ),
    ownsItself: (focus.owners?.owners ?? []).some(
      ({ key }) => key === largest.holder
    ),
  } satisfies ControlBar as ControlBar
})
