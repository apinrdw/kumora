import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover"
import type { StockCode } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment, useState, type ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import { BreadthList } from "@/components/market-ocean/breadth-list"
import {
  BREADTH_GROUPS,
  type BreadthRow,
  type MarketStrip,
} from "@/lib/market-strip"
import { BreadthGroup } from "@/lib/breadth-group"
import { sizeFigure } from "@/lib/bubbles"
import { compact, NONE } from "@/lib/format"

// Each figure's place is as wide as its longest text of a usual day, such as
// Rp999.99 M, 999.99 K or 999. The figures then come in and grow without
// moving one another or adding a line to the header.
// Decision: Market Ocean's header keeps one height while its day loads
// (apps/dashboard/docs/adr/0208-market-ocean-s-header-keeps-one-height-while-its-day-loads.md)
const PLACE = {
  value: "min-w-[8.2em]",
  frequency: "min-w-[6.3em]",
  up: "min-w-[3.2em]",
  down: "min-w-[4.6em]",
  unchanged: "min-w-[7.3em]",
} as const satisfies Record<"value" | "frequency" | BreadthGroup, string>

function Figure({
  label,
  className,
  children,
}: {
  label: string
  className: string
  children: ReactNode
}) {
  return (
    <span aria-label={label} className={cn("whitespace-nowrap", className)}>
      <span className="text-muted-foreground">{label} </span>
      {children}
    </span>
  )
}

// The day's value and frequency, and the up / down / unchanged counts, each
// shown as what `breadthCount` returns for its group and its label and figure.
// Each is a dash while there are no `figures` yet.
function FlowFigures({
  figures,
  breadthCount,
}: {
  figures: MarketStrip | undefined
  breadthCount: (group: BreadthGroup, count: ReactNode) => ReactNode
}) {
  return (
    <>
      <Figure label="Value" className={PLACE.value}>
        <b className="num">
          {figures === undefined
            ? NONE
            : Effect.runSync(sizeFigure("value", figures.value))}
        </b>
      </Figure>
      <Figure label="Freq" className={PLACE.frequency}>
        <b className="num">
          {figures === undefined
            ? NONE
            : Effect.runSync(compact(figures.frequency))}
        </b>
      </Figure>
      {BreadthGroup.literals.map((group) => {
        const { name: label, tone } = BREADTH_GROUPS[group]
        const count = (
          <>
            <span className="text-muted-foreground">{label} </span>
            <b className={cn("num", tone)}>
              {figures?.breadth[group].length ?? NONE}
            </b>
          </>
        )
        return <Fragment key={group}>{breadthCount(group, count)}</Fragment>
      })}
    </>
  )
}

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
  rows: ReadonlyArray<BreadthRow> | undefined
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          "m-0 inline h-auto cursor-pointer rounded-sm border-0 bg-transparent p-0 text-left whitespace-nowrap text-inherit underline decoration-dotted underline-offset-4 [font:inherit] hover:decoration-solid",
          PLACE[group],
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
 * Market Ocean's market figures on the live day, for a header strip that lays
 * them out and reads them each second (strip-store.ts): value, frequency
 * and Breadth counts, each Breadth count opening its group's list. `figures`
 * is the one read each second, so the lists refresh with the counts; none
 * until the day's are in.
 */
export function OceanFigures({
  figures,
  selected,
  onSelect,
}: {
  figures: MarketStrip | undefined
  selected: StockCode
  onSelect: (code: StockCode) => void
}) {
  return (
    <div role="group" aria-label="Market figures" className="contents">
      <FlowFigures
        figures={figures}
        breadthCount={(group, count) => (
          <BreadthPopover
            group={group}
            count={count}
            rows={figures?.breadth[group]}
            selected={selected}
            onSelect={onSelect}
          />
        )}
      />
    </div>
  )
}
