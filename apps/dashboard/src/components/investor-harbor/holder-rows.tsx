// The side panel's Holders (spec apinrdw/kumora#1053, "Holder rows"): a
// stock's holders or a holder's stocks, both bands ranked by stake as one
// list, each row with its own bar on a fixed 0–100% track. A stock's list
// ends in its Under 1%.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import { Delta } from "@/components/k/delta"
import {
  lotsChangeSize,
  percentChangeSize,
  percentOf,
} from "@/components/stocks/holder-cells"
import { KSEI_TYPE_LABELS } from "@/domain/holdings"
import { count, rupiah, shares } from "@/lib/format"
import type { BandHolder, FocusView } from "@/lib/investor-harbor"
import {
  BAND_TITLE,
  type MapNode,
  ORIGIN_LABEL,
} from "@/lib/investor-harbor-graph"
import { nodeId } from "@/lib/investor-harbor-ids"

import { AccountLines } from "./account-lines"
import { dotOf } from "./map-scene"
import { crossingText, ShownMoveChip } from "./move-chip"
import { usePoints } from "./pointing"
import { SelectButton } from "./select-button"
import { Swatch } from "./swatch"

type Focus = FocusView & { readonly kind: "stock" | "holder" }

// Most % first; a tie keeps its band's order, the 5% band's first.
const rankedOf = ({ bands }: Focus) =>
  Effect.sync(() =>
    bands
      .flatMap(({ holders }) => holders)
      .sort(
        (one, other) => other.percentageHundredths - one.percentageHundredths
      )
  )

// What no ≥1% holder holds, × 100: never below none, should the reports
// sum past 100%.
const underOneOf = ({ bands }: Focus) =>
  Effect.sync(() =>
    Math.max(
      0,
      10_000 -
        bands.reduce((sum, { totalHundredths }) => sum + totalHundredths, 0)
    )
  )

// A row's meta line, but its move: a crossing's other side first, and the
// owner's mark, which its dot has too, last.
const metaOf = Effect.fnUntraced(function* (
  holder: BandHolder,
  focus: Focus["kind"],
  owner: boolean
) {
  return [
    yield* crossingText(holder),
    holder.origin === undefined
      ? "Origin unknown"
      : ORIGIN_LABEL[holder.origin],
    holder.investorType === undefined
      ? "Type unknown"
      : KSEI_TYPE_LABELS[holder.investorType],
    focus === "stock"
      ? `in ${yield* count(holder.stocks ?? 1, "stock", "stocks")}`
      : undefined,
    // Never parted from its unit.
    (yield* shares(holder.shares)).replaceAll(" ", "\u00a0"),
    owner ? "Ultimate beneficial owner" : undefined,
  ]
    .filter((each) => each !== undefined)
    .join(" · ")
})

// Its stake on the stock's listed shares, ticked at 5% and 50%.
function Track({ hundredths, color }: { hundredths: number; color: string }) {
  return (
    <div
      aria-hidden
      className="bg-elevated relative col-start-2 my-0.5 h-1.5 overflow-hidden rounded-full"
    >
      <i
        data-bar
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${hundredths / 100}%`, background: color }}
      />
      <span className="absolute inset-y-0 left-[5%] w-px bg-(--border-strong)" />
      <span className="absolute inset-y-0 left-1/2 w-px bg-(--border-strong)" />
    </div>
  )
}

const ROW =
  "grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 border-t border-(--border-subtle) py-2.5 first:border-t-0"
const PERCENT = "num text-right text-[15px] leading-[22px] font-semibold"
// Cut off, and reachable in the panel's tooltip (`cutOff` in pointing.ts),
// where the panel has room; wrapped where it has less, or where the pointer is
// a finger, which no tooltip shows for.
const CUT = "min-w-0 wrap-anywhere not-pointer-coarse:@min-[26rem]:truncate"
const META =
  "col-span-2 col-start-2 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground"
const ACCOUNTS = "col-span-2 col-start-2 flex flex-col text-[12px]"

function RowName({
  holder,
  focus,
  node,
  onSelect,
}: {
  holder: BandHolder
  focus: Focus["kind"]
  node: string
  onSelect: (id: string) => void
}) {
  return focus === "stock" ? (
    <SelectButton
      node={node}
      onSelect={onSelect}
      className={cn(CUT, "font-semibold")}
      cut
    >
      {holder.name}
    </SelectButton>
  ) : (
    <>
      <SelectButton node={node} onSelect={onSelect} className="font-semibold">
        {holder.code}
      </SelectButton>
      <span data-cut className={CUT}>
        {holder.issuerName ?? "Issuer unknown"}
      </span>
    </>
  )
}

// Its move as the holder moves show it: the chip, the % and the lots.
function Move({ holder }: { holder: BandHolder }) {
  const move = holder.shownChange
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <ShownMoveChip move={holder.shownMove} />
      {move?.percentageChange !== undefined && (
        <Delta value={move.percentageChange} size={percentChangeSize} />
      )}
      {move?.shareChange !== undefined && (
        <span className="num whitespace-nowrap">
          <Delta value={move.shareChange} size={lotsChangeSize} /> lots
        </span>
      )}
    </span>
  )
}

// A stock focus's holder, or a holder focus's stock: its %, its name, its
// node's dot, its band's tag above 5%, its value, its bar, its meta line,
// and above 5%, its securities accounts.
function HolderRow({
  holder,
  focus,
  accounts,
  nodes,
  onSelect,
}: {
  holder: BandHolder
  focus: Focus["kind"]
  accounts: Focus["accounts"]
  nodes: ReadonlyMap<string, MapNode>
  onSelect: (id: string) => void
}) {
  const id = Effect.runSync(
    focus === "stock"
      ? nodeId("holder", holder.holder)
      : nodeId("stock", holder.code)
  )
  const points = usePoints(id)
  const node = nodes.get(id)
  const dot = node && Effect.runSync(dotOf(node))
  const meta = Effect.runSync(metaOf(holder, focus, node?.owner !== undefined))
  return (
    <li
      {...points}
      className={`${ROW} data-on:bg-selected -mx-2 rounded-xs px-2 hover:bg-muted/50`}
    >
      <div className={PERCENT}>
        {Effect.runSync(percentOf(holder.percentageHundredths))}
      </div>
      <div className="flex min-w-0 items-center gap-2 text-[13px] leading-[22px]">
        <Swatch dot={dot} />
        <RowName holder={holder} focus={focus} node={id} onSelect={onSelect} />
        {holder.band === "5%" && (
          <span className="bg-elevated text-secondary-text inline-flex h-[18px] shrink-0 items-center rounded-xs px-1.5 text-[11px] font-medium whitespace-nowrap">
            {BAND_TITLE["5%"]}
          </span>
        )}
      </div>
      <div className="num text-right text-[13px] leading-[22px] font-semibold whitespace-nowrap">
        {holder.value !== undefined && Effect.runSync(rupiah(holder.value))}
      </div>
      <Track
        hundredths={holder.percentageHundredths}
        color={dot?.color ?? "var(--text-muted)"}
      />
      <div className={META}>
        <span>{`${meta} ·`}</span>
        <Move holder={holder} />
      </div>
      <AccountLines holder={holder} accounts={accounts} className={ACCOUNTS} />
    </li>
  )
}

// What no ≥1% holder holds: its %, and no value, the read having no count
// of the stock's listed shares.
function UnderOne({ hundredths }: { hundredths: number }) {
  return (
    <li className={ROW}>
      <div className={PERCENT}>{Effect.runSync(percentOf(hundredths))}</div>
      <div className="text-secondary-text text-[13px] leading-[22px] font-semibold">
        Under 1%
      </div>
      <div />
      <Track hundredths={hundredths} color="var(--border-strong)" />
      <p className={META}>
        What no ≥1% holder holds. The reports list no one in it.
      </p>
    </li>
  )
}

export function HolderRows({
  focus,
  nodes,
  onSelect,
}: {
  focus: Focus
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
  onSelect: (id: string) => void
}) {
  const ranked = Effect.runSync(rankedOf(focus))
  const noun: readonly [string, string] =
    focus.kind === "stock" ? ["holder", "holders"] : ["stock", "stocks"]
  return (
    <section aria-labelledby="holders" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 id="holders" className="text-[15px] font-semibold">
          Holders
        </h3>
        <p className="text-[13px] text-muted-foreground">
          {`${Effect.runSync(count(ranked.length, ...noun))} at 1% or more`}
        </p>
      </div>
      <ol aria-label="Holders">
        {/* Decision: a page renders a list of stored rows through BoundedRows
            (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
        <BoundedRows rows={ranked}>
          {(holder): ReactNode => (
            <HolderRow
              key={`${holder.code} ${holder.holder}`}
              holder={holder}
              focus={focus.kind}
              accounts={focus.accounts}
              nodes={nodes}
              onSelect={onSelect}
            />
          )}
        </BoundedRows>
        {focus.kind === "stock" && (
          <UnderOne hundredths={Effect.runSync(underOneOf(focus))} />
        )}
      </ol>
    </section>
  )
}
