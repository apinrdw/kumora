// A report kind's parse coverage at a glance, on its row: its last trading days or
// months (lib/parse-coverage-strip.ts), oldest first. Each state differs in shape
// as well as color, as the grid's marks do, but for a late report's, which is
// Missing's in red: its tooltip says it is late. The strip counts the states,
// late ones apart, for a screen reader.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { count } from "@/lib/format"
import { dayStrip, monthStrip } from "@/lib/parse-coverage-strip"
import type { ParseCoverageCell } from "@/server/holdings/parse-coverage"

import { Nothing } from "./archive-table"
import {
  parseCoverageMark,
  type ParseCoverageGridProps,
} from "./parse-coverage-card"

// A full bar, a shorter one, an outlined one, a short outlined one, a
// dashed one and a low line, red for a late report.
const BAR = {
  parsed: "h-5 bg-up/60",
  stale: "h-3 bg-warning/80",
  failed: "border-down h-5 border-2",
  empty: "border-strong h-3 border",
  "not-parsed": "border-strong h-5 border border-dashed",
  missing: "h-1 bg-current",
} as const satisfies Record<ParseCoverageCell["state"], string>

// The states as the strip counts them, a late report apart from the other
// missing ones.
const COUNTED = [
  "parsed",
  "stale",
  "failed",
  "empty",
  "not parsed yet",
  "missing",
  "missing and late",
] as const

const countedAs = Effect.fnUntraced(function* (
  cell: ParseCoverageCell
): Effect.fn.Return<(typeof COUNTED)[number]> {
  if (cell.state === "not-parsed") return "not parsed yet"
  return cell.state === "missing" && cell.late ? "missing and late" : cell.state
})

// "Last 23 trading days: 22 parsed, 1 failed"
const summaryOf = Effect.fnUntraced(function* (
  cells: ReadonlyArray<ParseCoverageCell>,
  layout: ParseCoverageGridProps["layout"]
) {
  const states = yield* Effect.forEach(cells, countedAs)
  const counts = COUNTED.flatMap((counted) => {
    const of = states.filter((state) => state === counted).length
    return of === 0 ? [] : [`${of} ${counted}`]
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

export function ParseCoverageStrip({ grid }: { grid: ParseCoverageGridProps }) {
  const cells = Effect.runSync(cellsOf(grid))
  if (cells.length === 0) return <Nothing />
  return (
    <>
      <span aria-hidden className="inline-flex h-5 items-end gap-0.5">
        {cells.map((cell) => {
          const { label } = Effect.runSync(parseCoverageMark(cell))
          return (
            <span
              key={cell.date}
              title={`${cell.date}: ${label}`}
              className={cn(
                "w-[7px] rounded-[2px]",
                BAR[cell.state],
                cell.state === "missing" &&
                  (cell.late ? "text-down" : "text-muted-foreground")
              )}
            />
          )
        })}
      </span>
      <span className="sr-only">
        {Effect.runSync(summaryOf(cells, grid.layout))}
      </span>
    </>
  )
}
