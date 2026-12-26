// What the Insider tab's rows and their transactions show alike.
import { WibDate } from "@workspace/relay"
import type { TooltipController } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"
import { Array as Arr, Effect, Schema } from "effect"
import { type CSSProperties, Fragment, type ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import { NONE } from "@/lib/format"
import { dayDateLabel } from "@/lib/stock-page-display"

export type Tip = TooltipController<string>

// A tooltip trigger drawn as its own text or badge, with the focus ring:
// once hydrated, ui-sdk styles every trigger as a bordered button.
export const PLAIN_TRIGGER = cn(
  "h-auto cursor-default rounded-xs border-0 bg-transparent p-0 text-inherit [font:inherit]",
  kFocus
)

export const isRealDay = Schema.is(WibDate)

// A date that isn't real, which marks its row as not adding up, as filed.
export const day = (date: string | undefined) =>
  date !== undefined && isRealDay(date)
    ? dayDateLabel(date)
    : Effect.succeed(date ?? NONE)

// The most rows of one table.
const TABLE_ROWS = 20

// A long list as tables side by side, as many as `className`'s columns fit,
// each with its own header: a wide screen reads it at a glance, and a narrow
// one meets the header again as it scrolls. `children` draws one table of its
// rows, named after `label` and their places in the list. `--tables` is how
// many there are.
export function SideBySideTables<Row>({
  rows,
  label,
  className,
  children,
}: {
  rows: ReadonlyArray<Row>
  label: string
  className: string
  children: (rows: ReadonlyArray<Row>, name: string) => ReactNode
}) {
  const tables = Arr.chunksOf(rows, TABLE_ROWS)
  return (
    <div
      style={{ "--tables": tables.length } as CSSProperties}
      className={cn("grid items-start gap-x-8 gap-y-3", className)}
    >
      {tables.map((each, index) => {
        const before = index * TABLE_ROWS
        return (
          <Fragment key={index}>
            {children(
              each,
              `${label} ${before + 1} to ${before + each.length}`
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
