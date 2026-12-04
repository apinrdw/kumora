// The attachments of a range of disclosure days, by the first eight digits
// of their key, which are its publish date: the table's primary key starts
// with it, and no index covers the ~600k stored attachments by day.
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { dayAfter } from "./disclosure-day.ts"

// Attachments of the days daysRange gives the params of.
export const IN_RANGE = "disclosure_key >= ? AND disclosure_key < ?"

// IN_RANGE's params for the days `from` to `to`.
export const daysRange = Effect.fnUntraced(function* (
  from: WibDate,
  to: WibDate
) {
  const compact = (date: WibDate) => date.replaceAll("-", "")
  return [compact(from), compact(yield* dayAfter(to))] as const
})
