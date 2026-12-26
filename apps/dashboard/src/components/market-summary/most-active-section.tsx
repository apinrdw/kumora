import { Effect } from "effect"
import { useState } from "react"

import { KSegmentedControl } from "@/components/k/segmented-control"
import type {
  ActiveBy,
  ForeignFlow,
  MostActive,
  Part,
} from "@/lib/market-summary"

import { RankedTable, rankedColumns } from "./ranked-table"
import { SummarySection } from "./summary-section"

// Each ranking shows the figure it ranks by.
const COLUMNS = {
  value: Effect.runSync(rankedColumns(["last", "changePercent", "value"])),
  volume: Effect.runSync(rankedColumns(["last", "changePercent", "volume"])),
  frequency: Effect.runSync(
    rankedColumns(["last", "changePercent", "frequency"])
  ),
}

const RANKINGS: ReadonlyArray<{ value: ActiveBy; label: string }> = [
  { value: "value", label: "Value" },
  { value: "volume", label: "Volume" },
  { value: "frequency", label: "Freq" },
]

/**
 * Most active: the codes with the most value, volume in lots or
 * frequency over every board, one ranking at a time, value first. The pick
 * lasts as long as the page.
 */
export function MostActiveSection({
  part,
  foreign,
  className,
}: {
  part: Part<MostActive>
  foreign: Part<ForeignFlow>
  className?: string
}) {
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
      className={className}
    >
      {(ranked) => (
        <RankedTable
          label="Most active"
          rows={ranked[by]}
          foreign={foreign}
          columns={COLUMNS[by]}
          empty="No code traded"
        />
      )}
    </SummarySection>
  )
}
