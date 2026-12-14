import type { Sweep } from "@workspace/relay"
import { Effect } from "effect"

import { pricePath, priceTicks } from "@/lib/sweeps"

/**
 * A sweep row's `lots @ path (N ticks)` cell. The lots and the path truncate
 * first; the ticks stay whole, since they are what a narrow row would lose.
 */
export function LotsAtPrice({
  lots,
  sweep,
}: {
  // The lots as the row writes them: `own/whole` under a broker filter.
  lots: string
  sweep: Sweep
}) {
  const ticks = Effect.runSync(priceTicks(sweep))
  return (
    <span className="flex min-w-0 gap-1">
      <span className="truncate">
        {lots} @ {Effect.runSync(pricePath(sweep))}
      </span>
      {/* A flex gap draws the space; this one is for copied and read text. */}
      {ticks !== undefined && " "}
      {ticks !== undefined && (
        <span data-ticks className="shrink-0 text-muted-foreground">
          {ticks}
        </span>
      )}
    </span>
  )
}
