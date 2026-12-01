// A register report's figure beside the band's of the same holder (spec
// apinrdw/kumora#835, user story 20).
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"
import type {
  HolderMapLink,
  HolderMapOwner,
} from "@/server/holdings/holder-map-schema"

// What a band lists a holder at.
export type BandFigure = Pick<HolderMapLink, "band" | "percentageHundredths">

// A band's figure has two decimals, rounded or cut off, and a report's three:
// within one hundredth they say the same.
const SAME_THOUSANDTHS = 10

// The band's figure of the holder whose a row's is, the row's own when direct
// and the route's when not, when the two differ. `holders` are the stock's.
//
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0153-an-ultimate-beneficial-owners-link-carries-no-stake.md)
export const bandFigureOf = (
  {
    direct,
    holder,
    through,
    thousandths,
  }: Pick<HolderMapOwner, "direct" | "through" | "thousandths"> & {
    readonly holder: HolderKey | undefined
  },
  holders: ReadonlyMap<HolderKey, HolderMapLink>
) =>
  Effect.sync((): BandFigure | undefined => {
    const key = direct ? holder : through
    const held = key === undefined ? undefined : holders.get(key)
    if (held === undefined || thousandths === undefined) return undefined
    const { band, percentageHundredths } = held
    return Math.abs(thousandths - percentageHundredths * 10) < SAME_THOUSANDTHS
      ? undefined
      : { band, percentageHundredths }
  })
