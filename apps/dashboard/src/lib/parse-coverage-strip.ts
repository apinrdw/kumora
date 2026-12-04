// The cells of a report kind's parse coverage strip
// (components/admin/archive/parse-coverage-strip.tsx): its last trading days or
// months, oldest first, its missing and late reports among them.
import { Effect } from "effect"

import type {
  DailyParseCoverage,
  ParseCoverage,
  ParseCoverageCell,
} from "@/server/holdings/parse-coverage"

const STRIP_DAYS = 23
const STRIP_MONTHS = 12

// The newest `most` of the cells that aren't blank, oldest first.
const newestOf = Effect.fnUntraced(function* (
  cells: ReadonlyArray<ParseCoverageCell | null>,
  most: number
) {
  return cells
    .filter((cell) => cell !== null)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-most)
})

/** A daily kind's last 23 trading days. */
export const dayStrip = (parseCoverage: DailyParseCoverage) =>
  newestOf(
    parseCoverage.flatMap(({ days }) => days),
    STRIP_DAYS
  )

/** A monthly kind's last 12 months. */
export const monthStrip = (parseCoverage: ParseCoverage) =>
  newestOf(
    parseCoverage.flatMap(({ months }) => months),
    STRIP_MONTHS
  )
