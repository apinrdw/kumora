// The Major holders table's month columns (spec apinrdw/kumora#479, "Major
// holders panel"; apinrdw/kumora#474's amendment), once the Every month grid
// below it: a holder's % in every above-1% month, the panel's month outlined
// and each Holdings month's header a button that makes it the Holdings month.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { CSSProperties } from "react"

import { kFocus } from "@/components/k/styles"
import { MOVEMENT } from "@/components/stocks/holder-movement"
import { monthOf } from "@/domain/holdings"
import type { MonthCell } from "@/lib/every-month"
import type { MonthPick } from "@/lib/holdings-month"
import { lotsOfShares, plain } from "@/lib/format"
import { shortMonth } from "@/lib/stock-page-display"
import type { MajorHoldersMonth } from "@/server/holdings/stock-page"

// Each move's mark, worded and coloured as the table's chip for it.
const MARK = {
  up: {
    text: "▲",
    label: `${MOVEMENT.up.label} from the month before`,
    className: MOVEMENT.up.text,
  },
  down: {
    text: "▼",
    label: `${MOVEMENT.down.label} from the month before`,
    className: MOVEMENT.down.text,
  },
  return: {
    text: "•",
    label: `${MOVEMENT.new.label}, back after a month not listed`,
    className: MOVEMENT.new.text,
  },
} as const

// A cell's tint, as strong as its `--shade`.
const SHADE =
  "bg-[color-mix(in_oklab,var(--semantic-info)_var(--shade),transparent)]"

// The month cells the table's server render holds: its rows are as many as
// fit, so a stock of many months renders fewer rows there.
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const CELLS_SHOWN = 6_000

const OUTLINE = "data-selected:shadow-[inset_0_0_0_1.5px_var(--text-primary)]"

// One header per month, the panel's month marked current. Only a Holdings
// month's header is a button: another would set a month other than its own.
export function MonthHeads({
  months,
  selected,
  pick,
}: {
  months: ReadonlyArray<MajorHoldersMonth>
  // The panel's month's data date.
  selected: string
  pick: MonthPick
}) {
  return months.map(({ dataDate }) => {
    const month = Effect.runSync(monthOf(dataDate))
    const label = Effect.runSync(shortMonth(dataDate))
    const current = dataDate === selected
    return (
      <th
        key={dataDate}
        scope="col"
        data-month={dataDate}
        aria-current={current || undefined}
        className="p-0! text-right"
      >
        {pick.months.includes(month) ? (
          <button
            type="button"
            aria-pressed={current}
            onClick={() => pick.onMonth(month)}
            className={cn(
              "hover:bg-elevated w-full rounded-xs px-2 py-1.5 text-right text-[12px] hover:text-foreground",
              current && "text-foreground",
              kFocus
            )}
          >
            {label}
          </button>
        ) : (
          <span className="block px-2 py-1.5 text-[12px]">{label}</span>
        )}
      </th>
    )
  })
}

// A holder's cell per month: its summed %, shaded by `largest`, with its
// move, or a dot where it isn't listed.
export function MonthCells({
  cells,
  months,
  selected,
  largest,
}: {
  cells: ReadonlyArray<MonthCell | undefined>
  months: ReadonlyArray<MajorHoldersMonth>
  selected: string
  largest: number
}) {
  return cells.map((cell, index) => {
    const outlined = months[index]?.dataDate === selected
    if (cell === undefined)
      return (
        <td
          key={index}
          data-month
          title="Not listed"
          data-selected={outlined || undefined}
          className={cn(
            "text-center align-middle! text-[12px] text-muted-foreground",
            OUTLINE
          )}
        >
          ·
        </td>
      )
    const mark = cell.move && MARK[cell.move]
    return (
      <td
        key={index}
        data-month
        title={`${Effect.runSync(lotsOfShares(cell.shares))} lots`}
        data-selected={outlined || undefined}
        className={cn(
          "num text-right align-middle! text-[12px] whitespace-nowrap text-foreground",
          SHADE,
          OUTLINE
        )}
        style={
          {
            "--shade": `${Math.round(8 + (50 * cell.hundredths) / largest)}%`,
          } as CSSProperties
        }
      >
        {Effect.runSync(plain(cell.hundredths / 100, 2))}
        {mark && (
          <span title={mark.label} className={cn("ml-0.5", mark.className)}>
            {mark.text}
          </span>
        )}
      </td>
    )
  })
}
