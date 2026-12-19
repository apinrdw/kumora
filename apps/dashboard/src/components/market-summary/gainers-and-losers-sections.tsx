import { Effect } from "effect"

import { rupiah } from "@/lib/format"
import {
  GAINERS_FLOOR,
  type GainersAndLosers,
  type Part,
} from "@/lib/market-summary"

import { RankedTable, rankedColumns } from "./ranked-table"
import { SummarySection } from "./summary-section"

const COLUMNS = Effect.runSync(rankedColumns(["last", "changePercent"]))

// The floor both lists keep, stated where a reader sees them.
const FLOOR = `Codes with ${Effect.runSync(rupiah(GAINERS_FLOOR))}+ on the regular board`

/** Top gainers and Top losers: two parts of the page from one ranking. */
export function GainersAndLosersSections({
  part,
}: {
  part: Part<GainersAndLosers>
}) {
  return (
    <>
      <SummarySection
        id="top-gainers"
        title="Top gainers"
        note={FLOOR}
        part={part}
      >
        {({ gainers }) => (
          <RankedTable
            label="Top gainers"
            rows={gainers}
            columns={COLUMNS}
            empty="No code over the floor rose"
          />
        )}
      </SummarySection>
      <SummarySection
        id="top-losers"
        title="Top losers"
        note={FLOOR}
        part={part}
      >
        {({ losers }) => (
          <RankedTable
            label="Top losers"
            rows={losers}
            columns={COLUMNS}
            empty="No code over the floor fell"
          />
        )}
      </SummarySection>
    </>
  )
}
