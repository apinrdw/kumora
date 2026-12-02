import type { ReactNode } from "react"
import { Effect } from "effect"

import type { MapNode } from "@/lib/investor-harbor-graph"

import { dotOf } from "./map-scene"
import { usePoints } from "./pointing"
import { Swatch } from "./swatch"

// A side panel list's row of a node the map draws, beside its dot.
export function NodeRow({
  id,
  nodes,
  children,
}: {
  id: string
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
  children: ReactNode
}) {
  const points = usePoints(id)
  const node = nodes.get(id)
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 rounded-xs px-2 py-1.5 hover:bg-muted/50"
    >
      <Swatch dot={node && Effect.runSync(dotOf(node))} className="mt-0.5" />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </li>
  )
}
