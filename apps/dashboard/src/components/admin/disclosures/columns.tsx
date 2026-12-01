// The Disclosures page's layout under its status and what needs attention:
// one column, or three equal ones near 5120px (spec apinrdw/kumora#854).
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

// 282rem of the page's own width (PANES_PAGE in archive/panes.tsx): a window
// of 4804px beside the sidebar, so 3840px keeps the one column, unlike
// Shareholding's panes. CSS alone places them, so each section is rendered
// once, in the one column's order. The second row's 1fr takes what a taller
// column needs, so no section of the first column moves for it.
const COLUMNS =
  "flex flex-col gap-6 @min-[282rem]/page:grid @min-[282rem]/page:grid-cols-[repeat(3,minmax(0,1fr))] @min-[282rem]/page:grid-rows-[auto_1fr] @min-[282rem]/page:items-start"

// No box of its own in the one column, where its sections are the page's.
const STACK =
  "contents @min-[282rem]/page:col-start-1 @min-[282rem]/page:flex @min-[282rem]/page:min-w-0 @min-[282rem]/page:flex-col @min-[282rem]/page:gap-6"

const COLUMN =
  "min-w-0 @min-[282rem]/page:row-span-2 @min-[282rem]/page:row-start-1"

/**
 * `days`, `months`, `log`, then `foot`, which three columns put under `days`.
 * The page they sit in carries PANES_PAGE.
 */
export function DisclosureColumns({
  days,
  months,
  log,
  foot,
}: {
  days: ReactNode
  months: ReactNode
  log: ReactNode
  foot: ReactNode
}) {
  return (
    <div className={COLUMNS}>
      <div className={cn(STACK, "@min-[282rem]/page:row-start-1")}>{days}</div>
      <div className={cn(COLUMN, "@min-[282rem]/page:col-start-2")}>
        {months}
      </div>
      <div className={cn(COLUMN, "@min-[282rem]/page:col-start-3")}>{log}</div>
      <div className={cn(STACK, "@min-[282rem]/page:row-start-2")}>{foot}</div>
    </div>
  )
}
