import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover"
import type { StockCode } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { useState, type ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import { FlowFigures } from "@/components/market-bubbles/market-strip-bar"
import { BreadthList } from "@/components/market-ocean/breadth-list"
import {
  BREADTH_GROUPS,
  type BreadthRow,
  type MarketStrip,
} from "@/lib/market-strip"
import type { BreadthGroup } from "@/lib/breadth-group"

// A Breadth count as a button that opens its group's list under it (spec
// apinrdw/kumora#1022, "Header popover"). A row click selects its code and
// closes the list; Escape closes it with focus back on the count.
function BreadthPopover({
  group,
  count,
  rows,
  selected,
  onSelect,
}: {
  group: BreadthGroup
  count: ReactNode
  rows: ReadonlyArray<BreadthRow>
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          "m-0 inline h-auto cursor-pointer rounded-sm border-0 bg-transparent p-0 whitespace-nowrap text-inherit underline decoration-dotted underline-offset-4 hover:decoration-solid",
          kFocus
        )}
      >
        {count}
      </PopoverTrigger>
      {/* Narrow screens: the popover keeps inside the viewport and its
          table scrolls inside it, never widening the page. */}
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="bg-elevated flex max-h-[min(32rem,var(--available-height))] w-[min(46rem,calc(100vw-1rem))] flex-col gap-2 overflow-hidden rounded-lg border border-border p-2.5 text-[13px] shadow-popover min-[160rem]:w-[60rem]"
      >
        <PopoverTitle className="m-0 text-xs font-medium text-muted-foreground">
          {BREADTH_GROUPS[group].name} codes
        </PopoverTitle>
        <BreadthList
          group={group}
          rows={rows}
          selected={selected}
          onSelect={(code) => {
            onSelect(code)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Market Ocean's market figures on the live day, for a header strip that
 * holds the rest and reads them each second (useStripNow): Market Ocean
 * Bubbles' strip's value, frequency and Breadth counts, each
 * Breadth count opening its group's list. `figures` is the one read each
 * second, so the lists refresh with the counts.
 */
export function OceanFigures({
  figures,
  selected,
  onSelect,
}: {
  figures: MarketStrip
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  return (
    <div
      role="group"
      aria-label="Market figures"
      className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-xs min-[160rem]:text-base"
    >
      <FlowFigures
        figures={figures}
        breadthCount={(group, count) => (
          <BreadthPopover
            group={group}
            count={count}
            rows={figures.breadth[group]}
            selected={selected}
            onSelect={onSelect}
          />
        )}
      />
    </div>
  )
}
