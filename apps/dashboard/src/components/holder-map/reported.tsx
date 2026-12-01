// The side panel's stocks that report a holder focus as a beneficial owner, or
// a stock focus's owners (spec apinrdw/kumora#835, stories 9 and 10), each with
// its report and the rows as printed: never a holding.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import type { FocusView } from "@/lib/holder-map"
import type { MapNode } from "@/lib/holder-map-graph"
import { nodeId } from "@/lib/holder-map-ids"
import { type MapOwner, ownerFocus } from "@/lib/holder-map-owners"
import type { ReportedStock } from "@/lib/holder-map-reported"

import { NodeRow } from "./node-row"
import { OwnerRows } from "./owner-rows"
import { reportLine } from "./owners"
import { RefocusLink } from "./refocus-link"

const TITLE: Record<FocusView["kind"], string> = {
  stock: "Other stocks of its reported beneficial owners",
  holder: "Reported beneficial owner of",
  custodian: "",
}

export function Reported({
  focus,
  nodes,
  toggle,
}: {
  focus: FocusView
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
  // Hides them on the map alone; a stock focus's is its owners' (owners.tsx).
  toggle: ReactNode
}) {
  if (focus.reported.length === 0 && !focus.reportedCut) return null
  return (
    <section aria-labelledby="reported" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="reported" className="text-[15px] font-semibold">
          {TITLE[focus.kind]}
        </h3>
        {focus.kind === "holder" && toggle}
      </div>
      {focus.reportedCut && (
        <p role="note" className="text-[13px] text-muted-foreground">
          There are too many to list: only the first by code are.
        </p>
      )}
      {focus.reported.length > 0 && (
        <ul
          aria-label={TITLE[focus.kind]}
          className="flex flex-col text-[13px]"
        >
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={focus.reported}>
            {(stock) => (
              <Stock
                key={stock.code}
                stock={stock}
                focus={focus.kind}
                nodes={nodes}
              />
            )}
          </BoundedRows>
        </ul>
      )}
    </section>
  )
}

function Stock({
  stock,
  focus,
  nodes,
}: {
  stock: ReportedStock
  focus: FocusView["kind"]
  nodes: ReadonlyMap<string, MapNode>
}) {
  const id = Effect.runSync(nodeId("stock", stock.code))
  return (
    <NodeRow id={id} nodes={nodes}>
      <RefocusLink to={{ stock: stock.code }} className="font-semibold">
        {stock.code}
      </RefocusLink>{" "}
      <span className="text-muted-foreground">
        {stock.issuerName ?? "Issuer unknown"}
      </span>
      {stock.owners.map((owner) => (
        <Rows key={owner.key} owner={owner} named={focus === "stock"} />
      ))}
      <div className="text-[12px] text-muted-foreground">
        {Effect.runSync(reportLine(stock))}
        {" · "}
        <a
          href={stock.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`${stock.code}'s PDF on IDX's site`}
          className={cn("text-info", kFocus)}
        >
          PDF on IDX's site
        </a>
      </div>
    </NodeRow>
  )
}

// One owner's rows of a stock's report.
function Rows({ owner, named }: { owner: MapOwner; named: boolean }) {
  return (
    <div className="text-[12px] text-muted-foreground">
      {named && (
        <RefocusLink
          to={Effect.runSync(ownerFocus(owner))}
          points={Effect.runSync(nodeId("holder", owner.key))}
          className="font-medium text-foreground"
        >
          {owner.name}
        </RefocusLink>
      )}
      <OwnerRows rows={owner.rows} />
    </div>
  )
}
