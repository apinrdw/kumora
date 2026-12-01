// The KSEI listing range (GLOSSARY.md): the months KSEI's lists cover. It is
// computed because nothing records what a run saw listed: on 2026-12-01 both
// listings held the 36 months from December 2023 to November 2026.
// Decision: the KSEI archive keeps November 2018 on, probed up to KSEI's lists
// (apps/dashboard/docs/adr/0049-the-ksei-archive-starts-at-november-2018.md)
import { wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

const LISTED_MONTHS = 36

// The first and last month (YYYY-MM) of the 36 ending at the last calendar
// month that has ended at `now` in WIB.
export const kseiListingRange = Effect.fnUntraced(function* (
  now: DateTime.DateTime
) {
  const runningMonth = DateTime.makeUnsafe(
    `${(yield* wibDateAt(now)).slice(0, 7)}-01T00:00:00Z`
  )
  const monthsAgo = (months: number) =>
    DateTime.formatIso(DateTime.subtract(runningMonth, { months })).slice(0, 7)
  return { first: monthsAgo(LISTED_MONTHS), last: monthsAgo(1) }
})
