// A report kind's coverage at a glance, on its row: its last trading days or
// months (lib/coverage-strip.ts), oldest first. Each state differs in shape
// as well as color, as the grid's marks do, and the strip counts them for a
// screen reader.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { count } from "@/lib/format"
import { dayStrip, monthStrip } from "@/lib/coverage-strip"
import type { ParseCoverageCell } from "@/server/holdings/parse-coverage"

import { Nothing } from "./archive-table"
import {
  PARSE_COVERAGE_STATE,
  type ParseCoverageGridProps,
} from "./parse-coverage-card"

// A full bar, a shorter one, an outlined one, a dashed one and a low line.
const BAR = {
  parsed: "h-5 bg-up/60",
  stale: "h-3 bg-warning/80",
  failed: "border-down h-5 border-2",
  "not-parsed": "border-strong h-5 border border-dashed",
  missing: "bg-muted-foreground h-1",
} as const satisfies Record<ParseCoverageCell["state"], string>

const labelOf = ({ state }: ParseCoverageCell) =>
  PARSE_COVERAGE_STATE[state].label

const LABELS = Object.values(PARSE_COVERAGE_STATE).map(({ label }) => label)

// "Last 23 trading days: 22 parsed, 1 failed"
const summaryOf = Effect.fnUntraced(function* (
  cells: ReadonlyArray<ParseCoverageCell>,
  layout: ParseCoverageGridProps["layout"]
) {
  const counts = LABELS.flatMap((label) => {
    const of = cells.filter((cell) => labelOf(cell) === label).length
    return of === 0 ? [] : [`${of} ${label.toLowerCase()}`]
  })
  const span =
    layout === "day"
      ? yield* count(cells.length, "trading day", "trading days")
      : yield* count(cells.length, "month", "months")
  return `Last ${span}: ${counts.join(", ")}`
})

const cellsOf = (grid: ParseCoverageGridProps) =>
  grid.layout === "day"
    ? dayStrip(grid.parseCoverage)
    : monthStrip(grid.parseCoverage)

export function CoverageStrip({ grid }: { grid: ParseCoverageGridProps }) {
  const cells = Effect.runSync(cellsOf(grid))
  if (cells.length === 0) return <Nothing />
  return (
    <>
      <span aria-hidden className="inline-flex h-5 items-end gap-0.5">
        {cells.map((cell) => (
          <span
            key={cell.date}
            title={`${cell.date}: ${labelOf(cell)}`}
            className={cn("w-[7px] rounded-[2px]", BAR[cell.state])}
          />
        ))}
      </span>
      <span className="sr-only">
        {Effect.runSync(summaryOf(cells, grid.layout))}
      </span>
    </>
  )
}
