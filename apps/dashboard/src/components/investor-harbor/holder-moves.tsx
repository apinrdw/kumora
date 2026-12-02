// The side panel's overview leads with what changed (spec apinrdw/kumora#893,
// "Side panel"): the bands' holder moves, the largest change in value first,
// each row selecting its node on the map.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { Delta } from "@/components/k/delta"
import {
  Change,
  lotsChangeText,
  MoveChip,
  offListText,
  percentOf,
} from "@/components/stocks/holder-cells"
import { MINUS, rupiah } from "@/lib/format"
import type { HolderMove } from "@/lib/investor-harbor"

import { periodLabel } from "./ladder"
import { ShownMoveChip } from "./move-chip"
import { usePoints } from "./pointing"
import { SelectButton } from "./select-button"

// A change of value in rupiah, an amount, so signed.
export const valueChangeText = (value: number) =>
  Effect.map(
    rupiah(Math.abs(value)),
    (figure) => `${value < 0 ? MINUS : "+"}${figure}`
  )

export function HolderMoves({
  moves,
  focus,
  onSelect,
}: {
  moves: ReadonlyArray<HolderMove>
  focus: "stock" | "holder"
  onSelect: (id: string) => void
}) {
  return (
    <section aria-labelledby="holder-moves" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 id="holder-moves" className="text-[15px] font-semibold">
          Holder moves
        </h3>
        {moves.length > 0 && (
          <p className="text-[12px] text-muted-foreground">
            Against each report's period before
          </p>
        )}
      </div>
      {moves.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3.5 py-3 text-[13px] text-muted-foreground">
          No holding moved against its period before.
        </p>
      ) : (
        <ul aria-label="Holder moves" className="text-[13px]">
          {moves.map((move) => (
            <MoveRow
              key={`${move.kind} ${move.node}`}
              move={move}
              focus={focus}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

// What a row says under its name: the change in % and lots and the stake
// now, or when it left and its last stake.
function MoveLine({ move }: { move: HolderMove }) {
  if (move.kind === "off list") {
    const { left } = move
    return (
      <>
        Left the list {Effect.runSync(periodLabel(left.band, left.since))} ·
        last {Effect.runSync(percentOf(left.percentageHundredths))}
      </>
    )
  }
  const { holding } = move
  const change = holding.move?.percentageChange
  return (
    <>
      {change !== undefined && (
        <>
          <Delta value={change / 100} className="text-[12px]" />
          {" · "}
        </>
      )}
      {holding.move?.shareChange !== undefined && (
        <>
          <Change value={holding.move.shareChange} text={lotsChangeText} /> lots
          {" · "}
        </>
      )}
      now {Effect.runSync(percentOf(holding.percentageHundredths))}
    </>
  )
}

function MoveRow({
  move,
  focus,
  onSelect,
}: {
  move: HolderMove
  focus: "stock" | "holder"
  onSelect: (id: string) => void
}) {
  const points = usePoints(move.node)
  const held = move.kind === "off list" ? move.left : move.holding
  // A holder focus's rows are its stocks.
  const label = focus === "holder" ? held.code : held.name
  const value = move.kind === "holding" ? move.holding.moveValue : undefined
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2.5 rounded-xs px-2 py-1.5 hover:bg-muted/50"
    >
      {move.kind === "off list" ? (
        <MoveChip
          move="off list"
          since={undefined}
          offListTip={Effect.runSync(
            offListText(move.left.band === "5%" ? "daily" : "monthly")
          )}
        />
      ) : (
        <ShownMoveChip move={move.holding.shownMove} />
      )}
      <SelectButton
        node={move.node}
        onSelect={onSelect}
        className="min-w-0 truncate text-left font-semibold"
      >
        {label}
      </SelectButton>
      <span className="num text-right text-[12px] whitespace-nowrap text-muted-foreground">
        {value === undefined ? "—" : Effect.runSync(valueChangeText(value))}
      </span>
      <span
        className={cn(
          "num col-start-2 col-end-4 flex flex-wrap items-baseline gap-x-1 text-[12px] text-muted-foreground"
        )}
      >
        <MoveLine move={move} />
      </span>
    </li>
  )
}
