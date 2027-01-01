// What Investor Harbor and Investor Tides say of the closes their values are
// at (apinrdw/kumora#1374).
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { dayDateLabel } from "./stock-page-display"

// After a failed read of the closes, or of the splits that fit them to a
// list's shares: there may well have been a close.
export const CLOSES_NOT_READ = "The closes couldn't be read, so no values."

// Why a value isn't the shares listed times the close: the split or bonus
// issue of `exDate` is between the two (`uncountedSplits`). `code` names the
// stock where the page shows several.
//
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const uncountedText = (exDate: WibDate, code?: StockCode) =>
  Effect.map(
    dayDateLabel(exDate),
    (on) =>
      `KSEI's list doesn't count ${code === undefined ? "the" : `${code}'s`} new shares of ${on} yet.`
  )
