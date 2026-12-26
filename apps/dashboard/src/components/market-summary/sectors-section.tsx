import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { changeText, plain, rupiahShort } from "@/lib/format"
import type { BreadthCounts, Part, SectorChange } from "@/lib/market-summary"
import { BREADTH_GROUPS } from "@/lib/market-strip"

import { DivergingBar } from "./diverging-bar"
import { CELL, LIST } from "./list-styles"
import { BREADTH_FILLS, ProportionBar } from "./proportion-bar"
import { SummarySection } from "./summary-section"

interface SectorRow {
  readonly sector: string
  readonly change: number | undefined
  /** The largest change of any sector, which every bar is drawn against. */
  readonly most: number
  readonly value: number
  readonly breadth: BreadthCounts
}

const changeWords = (n: number) => Effect.runSync(changeText(n))

const COLUMNS: ReadonlyArray<KColumn<SectorRow>> = [
  { key: "sector", label: "Sector", className: CELL },
  {
    key: "change",
    label: "Sector change",
    align: "right",
    description:
      "Its codes' change against the previous close, weighted by each one's value traded on the day. Not IDX's sector index.",
    className: cn(CELL, "w-[34%]"),
    cell: ({ sector, change, most }) => (
      <DivergingBar
        label={`${sector} change`}
        value={change}
        most={most}
        format={changeWords}
      >
        <Delta value={change} />
      </DivergingBar>
    ),
  },
  {
    key: "value",
    label: "Value",
    align: "right",
    className: CELL,
    cell: (row) => Effect.runSync(rupiahShort(row.value)),
  },
  {
    key: "breadth",
    label: "Up · Unch. · Down",
    align: "right",
    className: cn(CELL, "w-[21%] min-w-24"),
    cell: ({ breadth }) => (
      <div className="flex flex-col gap-0.5">
        <ProportionBar
          className="h-1.5"
          parts={BREADTH_FILLS.map(
            ([group, fill]) => [breadth[group], fill] as const
          )}
        />
        <span className="text-[11px] leading-[14px] text-muted-foreground">
          {BREADTH_FILLS.map(([group], at) => (
            <span key={group}>
              {at > 0 && " · "}
              {Effect.runSync(plain(breadth[group]))}
              <span className="sr-only"> {BREADTH_GROUPS[group].name}</span>
            </span>
          ))}
        </span>
      </div>
    ),
  },
]

/**
 * Each IDX-IC sector's Sector change, as a bar from zero and its figure, its
 * value and its Breadth on the day, led by the sector that rose most;
 * Unclassified holds the codes with no sector.
 */
export function SectorsSection({
  part,
  className,
}: {
  part: Part<ReadonlyArray<SectorChange>>
  className?: string
}) {
  return (
    <SummarySection
      id="sectors"
      title="Sector change"
      note="Value-weighted, not IDX's sector index"
      part={part}
      className={className}
    >
      {(sectors) => {
        const most = Math.max(
          0,
          ...sectors.map(({ change = 0 }) => Math.abs(change))
        )
        return (
          <KDataTable
            label="Sector change by IDX-IC sector"
            columns={COLUMNS}
            rows={sectors.map(({ change, ...sector }) => ({
              ...sector,
              change,
              most,
            }))}
            getRowId={(row) => row.sector}
            className={LIST}
          />
        )
      }}
    </SummarySection>
  )
}
