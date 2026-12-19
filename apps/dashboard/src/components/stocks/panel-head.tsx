// A Holdings panel's heading row: its title, the report month it shows and
// whether that is earlier than the Holdings month, its own controls, and an
// (i) button that opens its notes.
import { IconInfoCircle } from "@tabler/icons-react"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { KBadge } from "@/components/k/badge"
import { KIconButton } from "@/components/k/button"
import { type Month, monthOf } from "@/domain/holdings"
import { monthLabel } from "@/lib/stock-page-display"

export function PanelHead({
  id,
  title,
  shown,
  holdingsMonth,
  links,
  controls,
  notes,
}: {
  id: string
  title: string
  // The panel's report month, a data date or `YYYY-MM`; none for a panel
  // with no month at or before the Holdings month, or not by month.
  shown?: string | undefined
  holdingsMonth?: Month | undefined
  links?: ReactNode
  controls?: ReactNode
  notes: ReactNode
}) {
  const earlier =
    shown !== undefined &&
    holdingsMonth !== undefined &&
    Effect.runSync(monthOf(shown)) < holdingsMonth
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 id={id} className="text-[15px] font-semibold">
        {title}
      </h2>
      {shown !== undefined && (
        <span data-panel-month className="text-[13px] text-muted-foreground">
          {Effect.runSync(monthLabel(shown))}
        </span>
      )}
      {earlier && (
        <KBadge tone="warning" title="The report's newest month before it">
          {Effect.runSync(monthLabel(holdingsMonth))} not in this report
        </KBadge>
      )}
      {links}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {controls}
        <Popover>
          <PopoverTrigger
            render={
              <KIconButton
                icon={IconInfoCircle}
                label={`About ${title}`}
                size="sm"
              />
            }
          />
          <PopoverContent
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            className="bg-elevated flex w-[min(24rem,calc(100vw-1rem))] flex-col gap-1.5 rounded-md border border-border p-3 text-[12px] leading-[18px] text-foreground shadow-popover"
          >
            <PopoverTitle className="m-0 text-[12px] font-semibold">
              About {title}
            </PopoverTitle>
            {notes}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}

// The line a panel shows in place of its figures when its report has no
// month at or before the Holdings month.
export function NoMonth({
  report,
  holdingsMonth,
  first,
}: {
  report: string
  holdingsMonth: Month
  // The report's first month with the stock.
  first: string | undefined
}) {
  return (
    <p data-no-month className="text-[13px] text-muted-foreground">
      {report} has no month at or before{" "}
      {Effect.runSync(monthLabel(holdingsMonth))}
      {first !== undefined &&
        `. It starts in ${Effect.runSync(monthLabel(first))}`}
      .
    </p>
  )
}

// The line a panel shows over its figures when what it shows has no
// local/foreign split, so it shows combined holdings under Local or Foreign.
export function NoSplit({
  month,
  report,
  shown,
}: {
  // The month's label; none for every month the panel shows.
  month: string | undefined
  // The report, when the panel's title doesn't name it.
  report?: string
  // What the panel shows instead, combined, in the panel's words, such as
  // "all holdings".
  shown: string
}) {
  const where = report === undefined ? "" : ` in ${report}`
  return (
    <p data-origin-note className="text-[12px] text-muted-foreground">
      {month === undefined
        ? `No month${where} has a local/foreign split`
        : `${month} has no local/foreign split${where}`}
      , so {shown} are shown.
    </p>
  )
}
