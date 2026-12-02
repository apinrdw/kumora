// A holding's holder move, as the side panel's rows show it.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import {
  ChangeUnder,
  lotsChangeSize,
  percentChangeSize,
  percentOf,
} from "@/components/stocks/holder-cells"
import { MOVEMENT } from "@/components/stocks/holder-movement"
import type { MapHolder } from "@/lib/investor-harbor"
import type { ShownMove } from "@/lib/investor-harbor-graph"
import { dayDateLabel } from "@/lib/stock-page-display"

// A link's move as the side panel's chip shows it: Investor Tides' chips,
// and a crossing of 5% toned as the Up or Down it is.
const SHOWN_MOVE: Record<
  ShownMove,
  { readonly label: string; readonly text: string; readonly chip: string }
> = {
  new: MOVEMENT.new,
  up: MOVEMENT.up,
  down: MOVEMENT.down,
  transfer: MOVEMENT.transfer,
  unchanged: MOVEMENT.unchanged,
  "up into 5%": { ...MOVEMENT.up, label: "Up into 5%" },
  "down out of 5%": { ...MOVEMENT.down, label: "Down out of 5%" },
}

// Of a band's holding, the other side of 5% it crossed from.
export const crossingText = Effect.fnUntraced(function* ({
  crossing,
}: Pick<MapHolder, "crossing">) {
  if (crossing === undefined) return undefined
  return crossing.kind === "up into 5%"
    ? `${yield* percentOf(crossing.monthHundredths)} at month-end`
    : `Off the above-5% list since ${yield* dayDateLabel(crossing.since)}`
})

export function ShownMoveChip({ move }: { move: ShownMove }) {
  const { label, text, chip } = SHOWN_MOVE[move]
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-full text-[11px] font-semibold whitespace-nowrap",
        text,
        // Unchanged has no chip to be inset in.
        chip !== "" && "px-2",
        chip
      )}
    >
      {label}
    </span>
  )
}

// The chip of a holding's holder move, and under it what changed: a crossing's
// other side, or the holder move's change in % and lots.
export function ShownMoveCell({ holder }: { holder: MapHolder }) {
  const { crossing, move } = holder
  return (
    <div className="flex flex-col items-start gap-0.5">
      <ShownMoveChip move={holder.shownMove} />
      {crossing !== undefined && (
        <div className="text-[12px] text-muted-foreground">
          {Effect.runSync(crossingText(holder))}
        </div>
      )}
      {crossing === undefined && move !== undefined && (
        <>
          <ChangeUnder value={move.percentageChange} size={percentChangeSize} />
          <ChangeUnder value={move.shareChange} size={lotsChangeSize} />
        </>
      )}
    </div>
  )
}
