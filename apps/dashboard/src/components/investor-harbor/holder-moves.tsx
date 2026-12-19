// The side panel's overview leads with what changed (spec apinrdw/kumora#893,
// "Side panel"): the bands' holder moves, the largest change in value first,
// each row selecting its node on the map.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { periodLabel } from "@/lib/investor-harbor-graph"

import { BoundedRows } from "@/components/k/bounded-rows"
import { Delta } from "@/components/k/delta"
import {
  lotsChangeSize,
  MoveChip,
  offListText,
  percentOf,
} from "@/components/stocks/holder-cells"
import { directionTone, rupiah } from "@/lib/format"
import type { HolderMove, MapHolder } from "@/lib/investor-harbor"
import type { InvestorHarborLink } from "@/server/holdings/investor-harbor-schema"

import { TAP } from "./phone"
import { crossingText, ShownMoveChip } from "./move-chip"
import { usePoints } from "./pointing"
import { SelectButton } from "./select-button"

// What the Off list chip of a holding that left `band`'s report says.
export const leftTip = (band: InvestorHarborLink["band"]) =>
  offListText(band === "5%" ? "daily" : "monthly")

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
/** A holding's change in value, in rupiah: beside its % change, which
 * carries the triangle, only its colour; alone, a change of its own. Zero is
 * muted, with no sign. */
export function ValueChange({
  value,
  beside,
}: {
  value: number | undefined
  // Whether its % change is shown beside it.
  beside: boolean
}) {
  if (value === undefined || !beside)
    return <Delta value={value} size={rupiah} />
  return (
    <span
      className={cn(
        "num whitespace-nowrap",
        Effect.runSync(directionTone(value))
      )}
    >
      {Effect.runSync(rupiah(value))}
    </span>
  )
}

// A holding's move in figures, " · " apart, of the comparison its chip is:
// a crossing's other side of 5%, as its holder row says it, else its % change and
// lots; and where given its change in value and its stake now.
export function MoveFigures({
  holding,
  valueChange,
  now,
}: {
  holding: Pick<MapHolder, "crossing" | "shownChange">
  valueChange?: number | undefined
  // % × 100.
  now?: number
}) {
  const crossed = Effect.runSync(crossingText(holding))
  const move = holding.shownChange
  const percent = move?.percentageChange
  const parts = [
    crossed !== undefined && <span key="crossed">{crossed}</span>,
    percent !== undefined && <Delta key="%" value={percent / 100} />,
    move?.shareChange !== undefined && (
      <span key="lots">
        <Delta value={move.shareChange} size={lotsChangeSize} /> lots
      </span>
    ),
    valueChange !== undefined && (
      <ValueChange
        key="value"
        value={valueChange}
        beside={percent !== undefined}
      />
    ),
    now !== undefined && (
      <span key="now">now {Effect.runSync(percentOf(now))}</span>
    ),
  ].filter((part) => part !== false)
  return parts.flatMap((part, at) => (at === 0 ? [part] : [" · ", part]))
}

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
        <p className="text-[12px] text-muted-foreground">
          Against each report's period before
        </p>
      </div>
      <ul aria-label="Holder moves" className="text-[13px]">
        {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
        <BoundedRows rows={moves}>
          {(move) => (
            <MoveRow
              key={`${move.kind} ${move.node}`}
              move={move}
              focus={focus}
              onSelect={onSelect}
            />
          )}
        </BoundedRows>
      </ul>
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
  return <MoveFigures holding={holding} now={holding.percentageHundredths} />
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
  const holding = move.kind === "holding" ? move.holding : undefined
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2.5 rounded-xs px-2 py-1.5 hover:bg-muted/50"
    >
      {move.kind === "off list" ? (
        <MoveChip
          move="off list"
          since={undefined}
          offListTip={Effect.runSync(leftTip(move.left.band))}
          className={TAP}
        />
      ) : (
        <ShownMoveChip move={move.holding.shownMove} />
      )}
      <SelectButton
        node={move.node}
        onSelect={onSelect}
        // Wrapped on a phone, where a cut would clip its tap (phone.ts).
        // Decision: on a phone, Investor Harbor's controls take a 44 px tap
        // (apps/dashboard/docs/adr/0185-on-a-phone-investor-harbors-controls-take-a-44-px-tap.md)
        className="min-w-0 text-left font-semibold wrap-anywhere md:truncate"
      >
        {label}
      </SelectButton>
      <span className="num text-right text-[12px] whitespace-nowrap">
        <ValueChange
          value={holding?.moveValue}
          beside={holding?.shownChange?.percentageChange !== undefined}
        />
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
