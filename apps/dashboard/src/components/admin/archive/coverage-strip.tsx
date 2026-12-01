// A report kind's coverage at a glance, on its row: its last trading days or
// months (lib/coverage-strip.ts), oldest first. Each state differs in shape
// as well as color, as the grid's marks do, and the strip counts them for a
// screen reader.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { count } from "@/lib/format"
import { dayStrip, monthStrip, type StripSlot } from "@/lib/coverage-strip"
import type { ParseCoverageState } from "@/server/holdings/parse-coverage"

import { Nothing } from "./archive-table"
import {
  PARSE_COVERAGE_STATE,
  type ParseCoverageGridProps,
} from "./parse-coverage-card"

// A full bar, a shorter one, an outlined one, a dashed one, and for a slot
// with no report a low line.
const BAR = {
  parsed: "h-5 bg-up/60",
  stale: "h-3 bg-warning/80",
  failed: "border-down h-5 border-2",
  "not-parsed": "border-strong h-5 border border-dashed",
} as const satisfies Record<ParseCoverageState, string>
const NOT_HELD = { label: "Not held", className: "bg-border h-1" } as const

const labelOf = ({ cell }: StripSlot) =>
  cell === null ? NOT_HELD.label : PARSE_COVERAGE_STATE[cell.state].label

const LABELS = [
  ...Object.values(PARSE_COVERAGE_STATE).map(({ label }) => label),
  NOT_HELD.label,
]

// "Last 23 trading days: 22 parsed, 1 failed"
const summaryOf = Effect.fnUntraced(function* (
  slots: ReadonlyArray<StripSlot>,
  layout: ParseCoverageGridProps["layout"]
) {
  const counts = LABELS.flatMap((label) => {
    const of = slots.filter((slot) => labelOf(slot) === label).length
    return of === 0 ? [] : [`${of} ${label.toLowerCase()}`]
  })
  const span =
    layout === "day"
      ? yield* count(slots.length, "trading day", "trading days")
      : yield* count(slots.length, "month", "months")
  return `Last ${span}: ${counts.join(", ")}`
})

const slotsOf = (grid: ParseCoverageGridProps) =>
  grid.layout === "day"
    ? dayStrip(grid.parseCoverage)
    : monthStrip(grid.parseCoverage)

export function CoverageStrip({ grid }: { grid: ParseCoverageGridProps }) {
  const slots = Effect.runSync(slotsOf(grid))
  if (slots.length === 0) return <Nothing />
  return (
    <>
      <span aria-hidden className="inline-flex h-5 items-end gap-0.5">
        {slots.map((slot) => (
          <span
            key={slot.date}
            title={`${slot.cell?.date ?? slot.date}: ${labelOf(slot)}`}
            className={cn(
              "w-[7px] rounded-[2px]",
              slot.cell === null ? NOT_HELD.className : BAR[slot.cell.state]
            )}
          />
        ))}
      </span>
      <span className="sr-only">
        {Effect.runSync(summaryOf(slots, grid.layout))}
      </span>
    </>
  )
}
