import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { plain } from "@/lib/format"
import type { BreadthCounts, Part } from "@/lib/market-summary"
import { BREADTH_GROUPS, BreadthGroup } from "@/lib/market-strip"

import { SummarySection } from "./summary-section"

/** How many codes finished Up, Down and Unchanged on the day. */
export function BreadthSection({ part }: { part: Part<BreadthCounts> }) {
  return (
    <SummarySection
      id="breadth"
      title="Breadth"
      note="Against the previous close"
      part={part}
    >
      {(counts) => (
        <dl className="grid grid-cols-3 gap-3">
          {BreadthGroup.literals.map((group) => (
            <div key={group} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-secondary-text text-xs">
                {BREADTH_GROUPS[group].name}
              </dt>
              <dd
                className={cn(
                  "num text-xl leading-7 font-semibold",
                  BREADTH_GROUPS[group].tone
                )}
              >
                {Effect.runSync(plain(counts[group]))}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </SummarySection>
  )
}
