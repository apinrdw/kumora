import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { plain, rupiah } from "@/lib/format"
import type { BreadthCounts, Part, SectorChange } from "@/lib/market-summary"
import { BREADTH_GROUPS, BreadthGroup } from "@/lib/market-strip"

import { SummarySection } from "./summary-section"

interface SectorRow extends BreadthCounts {
  readonly sector: string
  readonly change: number | undefined
  readonly value: number
}

const COLUMNS: ReadonlyArray<KColumn<SectorRow>> = [
  { key: "sector", label: "Sector" },
  {
    key: "change",
    label: "Sector change",
    align: "right",
    description:
      "Its codes' change against the previous close, weighted by each one's value traded on the day. Not IDX's sector index.",
    cell: (row) => <Delta value={row.change} />,
  },
  {
    key: "value",
    label: "Value",
    align: "right",
    cell: (row) => Effect.runSync(rupiah(row.value)),
  },
  ...BreadthGroup.literals.map((group): KColumn<SectorRow> => ({
    key: group,
    label: BREADTH_GROUPS[group].name,
    align: "right",
    cell: (row) => Effect.runSync(plain(row[group])),
  })),
]

/**
 * Each IDX-IC sector's Sector change, value and Breadth on the day, led by
 * the sector that rose most; Unclassified holds the codes with no sector.
 */
export function SectorsSection({
  part,
}: {
  part: Part<ReadonlyArray<SectorChange>>
}) {
  return (
    <SummarySection
      id="sectors"
      title="Sector change"
      note="Value-weighted, not IDX's sector index"
      part={part}
      wide
    >
      {(sectors) => (
        <KDataTable
          label="Sector change by IDX-IC sector"
          columns={COLUMNS}
          rows={sectors.map(
            ({ sector, change, value, breadth }): SectorRow => ({
              sector,
              change,
              value,
              ...breadth,
            })
          )}
          getRowId={(row) => row.sector}
        />
      )}
    </SummarySection>
  )
}
