// The side panel's ultimate beneficial owners (spec apinrdw/kumora#835): what
// a stock's register report says, each person once with their rows as
// printed, none summed, then the rows the map doesn't draw; and why one is
// missing.
import { Effect } from "effect"
import type { ReactNode } from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import type { MapNode } from "@/lib/investor-harbor-graph"
import { nodeId } from "@/lib/investor-harbor-ids"
import {
  type MapOwner,
  ownerFocus,
  type OwnerSection,
} from "@/lib/investor-harbor-owners"

import { NodeRow } from "./node-row"
import { OwnerRows } from "./owner-rows"
import { RefocusLink } from "./refocus-link"
import { ReportLine } from "./report-line"
import { UndrawnRows } from "./undrawn-rows"

export function Owners({
  section,
  notes,
  nodes,
  toggle,
}: {
  // None when no report was published by the day.
  section: OwnerSection | undefined
  notes: ReadonlyArray<string>
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
  // Hides them on the map alone.
  toggle: ReactNode
}) {
  if (section === undefined && notes.length === 0) return null
  return (
    <section aria-labelledby="owners" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="owners" className="text-[15px] font-semibold">
          Ultimate beneficial owners
        </h3>
        {toggle}
      </div>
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
        <ReportLine report={section} />
      </p>
      {section.owners.length > 0 && (
        <ul
          aria-label="Ultimate beneficial owners"
          className="flex flex-col text-[13px]"
        >
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={section.owners}>
            {(owner) => <Owner key={owner.key} owner={owner} nodes={nodes} />}
          </BoundedRows>
        </ul>
      )}
      <UndrawnRows rows={section.undrawn} others={section.owners.length > 0} />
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
  return (
    <NodeRow id={id} nodes={nodes}>
      <RefocusLink
        to={Effect.runSync(ownerFocus(owner))}
        className="font-semibold"
      >
        {owner.name}
      </RefocusLink>
      <OwnerRows rows={owner.rows} />
    </NodeRow>
  )
}
