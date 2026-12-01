// The side panel's reported beneficial owners (spec apinrdw/kumora#835): what
// a stock's register report says, each person once with their rows as
// printed, none summed.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { BoundedRows } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import type { MapNode } from "@/lib/holder-map-graph"
import { nodeId } from "@/lib/holder-map-ids"
import {
  type MapOwner,
  ownerFocus,
  type OwnerSection,
  ownerRowText,
} from "@/lib/holder-map-owners"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { NodeRow } from "./node-row"
import { RefocusLink } from "./refocus-link"

export const reportLine = Effect.fnUntraced(function* ({
  period,
  published,
}: Pick<OwnerSection, "period" | "published">) {
  return `${yield* monthLabel(period)}'s register report, published ${yield* dayDateLabel(published)}`
})

export function Owners({
  section,
  nodes,
}: {
  // None when no report was published by the day.
  section: OwnerSection | undefined
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
}) {
  if (section === undefined) return null
  return (
    <section aria-labelledby="owners" className="flex flex-col gap-1">
      <h3 id="owners" className="text-[15px] font-semibold">
        Reported beneficial owners
      </h3>
      <p className="text-[13px] text-muted-foreground">
        {Effect.runSync(reportLine(section))}
        {" · "}
        <a
          href={section.url}
          target="_blank"
          rel="noreferrer"
          className={cn("text-info", kFocus)}
        >
          PDF on IDX's site
        </a>
      </p>
      {section.owners.length > 0 && (
        <ul
          aria-label="Reported beneficial owners"
          className="flex flex-col text-[13px]"
        >
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={section.owners}>
            {(owner) => <Owner key={owner.key} owner={owner} nodes={nodes} />}
          </BoundedRows>
        </ul>
      )}
    </section>
  )
}

function Owner({
  owner,
  nodes,
}: {
  owner: MapOwner
  nodes: ReadonlyMap<string, MapNode>
}) {
  const id = Effect.runSync(nodeId("holder", owner.key))
  return (
    <NodeRow id={id} nodes={nodes}>
      <RefocusLink
        to={Effect.runSync(ownerFocus(owner))}
        className="font-semibold"
      >
        {owner.name}
      </RefocusLink>
      {Effect.runSync(Effect.forEach(owner.rows, ownerRowText)).map(
        (text, at) => (
          <div key={at} className="num text-[12px] text-muted-foreground">
            {text}
          </div>
        )
      )}
    </NodeRow>
  )
}
