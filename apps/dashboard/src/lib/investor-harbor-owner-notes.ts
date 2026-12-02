// Why a stock focus lists no ultimate beneficial owners, or an older report's
// (spec apinrdw/kumora#835, user story 24).
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

import type { OwnerSection } from "./investor-harbor-owners"
import { dayDateLabel, monthLabel } from "./stock-page-display"

const unreadText = Effect.fnUntraced(function* (
  code: StockCode,
  { period, day }: NonNullable<InvestorHarborRead["unreadReport"]>,
  shown: boolean
) {
  const of = period === undefined ? "" : ` for ${yield* monthLabel(period)}`
  const instead = shown
    ? "so an earlier one is shown"
    : "so its ultimate beneficial owners aren't known"
  return `${code}'s register report${of}, published ${yield* dayDateLabel(day)}, couldn't be read, ${instead}.`
})

// A stock focus's, `asOf` the day the map is drawn as of.
export const ownerNotes = Effect.fnUntraced(function* (
  code: StockCode,
  asOf: WibDate,
  section: OwnerSection | undefined,
  unread: InvestorHarborRead["unreadReport"]
) {
  const notes: Array<string> = []
  if (unread !== undefined)
    notes.push(yield* unreadText(code, unread, section !== undefined))
  else if (section === undefined)
    notes.push(
      `No register report of ${code} is parsed on or before ${yield* dayDateLabel(asOf)}, so its ultimate beneficial owners aren't known.`
    )
  if (
    section !== undefined &&
    section.owners.length === 0 &&
    section.undrawn.length === 0
  )
    notes.push(
      "The register report's table is empty: it names no ultimate beneficial owner."
    )
  return notes
})
