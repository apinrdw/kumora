import { Effect } from "effect"
import { useState } from "react"

import { KSegmentedControl } from "@/components/k/segmented-control"
import type { ActiveBy, MostActive, Part } from "@/lib/market-summary"

import { RankedTable, rankedColumns } from "./ranked-table"
import { SummarySection } from "./summary-section"

const COLUMNS = Effect.runSync(
  rankedColumns(["last", "changePercent", "value", "volume", "frequency"])
)

const RANKINGS: ReadonlyArray<{ value: ActiveBy; label: string }> = [
  { value: "value", label: "Value" },
  { value: "volume", label: "Volume" },
  { value: "frequency", label: "Frequency" },
]

/**
 * Most active: the ten codes with the most value, volume in lots or
 * frequency over every board, one ranking at a time, value first. The pick
 * lasts as long as the page.
 */
export function MostActiveSection({ part }: { part: Part<MostActive> }) {
  // Local state, not a search param: the owner decided "The toggle's choice
  // is not kept" (spec apinrdw/kumora#1045, "Most active").
  const [by, setBy] = useState<ActiveBy>("value")
  return (
    <SummarySection
      id="most-active"
      title="Most active"
      note={
        part.state === "ready" ? (
          <KSegmentedControl
            label="Rank Most active by"
            options={RANKINGS}
            value={by}
            onPick={setBy}
          />
        ) : undefined
      }
      part={part}
      wide
    >
      {(ranked) => (
        <RankedTable
          label="Most active"
          rows={ranked[by]}
          columns={COLUMNS}
          empty="No code traded"
        />
      )}
    </SummarySection>
  )
}
