// The side panel's reported beneficial owners (spec apinrdw/kumora#835): what
// a stock's register report says, each person once with their rows as
// printed, none summed, then the rows the map doesn't draw; and why one is
// missing.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { BoundedRows } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import type { MapNode } from "@/lib/holder-map-graph"
import { nodeId } from "@/lib/holder-map-ids"
import { type MapOwner, type OwnerSection } from "@/lib/holder-map-owners"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { dotOf } from "./map-scene"
import { usePoints } from "./pointing"
import { OwnerRows } from "./owner-rows"
import { RefocusLink } from "./refocus-link"
import { Swatch } from "./swatch"
import { UndrawnRows } from "./undrawn-rows"

const reportLine = Effect.fnUntraced(function* ({
  period,
  published,
}: OwnerSection) {
  return `${yield* monthLabel(period)}'s register report, published ${yield* dayDateLabel(published)}`
})

export function Owners({
  section,
  notes,
  nodes,
}: {
  // None when no report was published by the day.
  section: OwnerSection | undefined
  notes: ReadonlyArray<string>
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
}) {
  if (section === undefined && notes.length === 0) return null
  return (
    <section aria-labelledby="owners" className="flex flex-col gap-1">
      <h3 id="owners" className="text-[15px] font-semibold">
        Reported beneficial owners
      </h3>
      {notes.map((note) => (
        <p key={note} role="note" className="text-[13px] text-muted-foreground">
          {note}
        </p>
      ))}
      {section && <Report section={section} nodes={nodes} />}
    </section>
  )
}

function Report({
  section,
  nodes,
}: {
  section: OwnerSection
  nodes: ReadonlyMap<string, MapNode>
}) {
  return (
    <>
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
      <UndrawnRows rows={section.undrawn} />
    </>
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
  const points = usePoints(id)
  const node = nodes.get(id)
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 rounded-xs px-2 py-1.5 hover:bg-muted/50"
    >
      <Swatch dot={node && Effect.runSync(dotOf(node))} className="mt-0.5" />
      <div className="min-w-0 wrap-anywhere">
        <RefocusLink to={{ holder: owner.key }} className="font-semibold">
          {owner.name}
        </RefocusLink>
        <OwnerRows rows={owner.rows} />
      </div>
    </li>
  )
}
