// The side panel's bands (spec apinrdw/kumora#790, "Side panel"): a tile of
// each, and a ladder of its holdings by stake, two lines a rung.
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { BoundedRows } from "@/components/k/bounded-rows"
import { Delta } from "@/components/k/delta"
import {
  ChangeUnder,
  lotsChangeSize,
  percentChangeSize,
  percentOf,
} from "@/components/stocks/holder-cells"
import { KSEI_TYPE_LABELS } from "@/domain/holdings"
import { count, plain, rupiah, shares } from "@/lib/format"
import type { BandHolder, BandSection } from "@/lib/investor-harbor"
import {
  BAND_TITLE,
  type MapNode,
  ORIGIN_LABEL,
} from "@/lib/investor-harbor-graph"
import { nodeId } from "@/lib/investor-harbor-ids"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { dotOf } from "./map-scene"
import { crossingText, ShownMoveChip } from "./move-chip"
import { usePoints } from "./pointing"
import { SelectButton } from "./select-button"
import { BAND_SWATCH, Swatch } from "./swatch"

type FocusKind = "stock" | "holder"

// What each focus's bands list.
const NOUN: Record<FocusKind, readonly ["holder" | "stock", string]> = {
  stock: ["holder", "holders"],
  holder: ["stock", "stocks"],
}

// The period a band's report is of: a trading day or an above-1% month.
export const periodLabel = (band: BandSection["band"], date: WibDate) =>
  band === "5%" ? dayDateLabel(date) : monthLabel(date)

// A band's figure and what it counts: a stock focus's total % and holders, a
// holder focus's value and stocks, or its stocks alone when none has a value,
// said when another band's are summed without them.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const figuresOf = Effect.fnUntraced(function* (
  { holders, totalHundredths, value }: BandSection,
  focus: FocusKind,
  held: HeldValue | undefined
) {
  const [one, many] = NOUN[focus]
  const counted = yield* count(holders.length, one, many)
  if (focus === "stock")
    return { figure: yield* percentOf(totalHundredths), counted }
  if (value === undefined) {
    const noun = holders.length === 1 ? one : many
    return {
      figure: yield* plain(holders.length),
      counted:
        held === undefined || holders.length === 0
          ? noun
          : `${noun}, none with a close`,
    }
  }
  return {
    figure: yield* rupiah(value.sum),
    counted:
      value.without === 0
        ? counted
        : `${counted}, ${value.without} without a close`,
  }
})

interface HeldValue {
  readonly sum: number
  // The holdings left out of it, a band of no close's every one.
  readonly without: number
}

// The bands' values summed, at the as-of day's close, and how many holdings
// have none; undefined when none has one.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const heldValueOf = (bands: ReadonlyArray<BandSection>) =>
  Effect.sync((): HeldValue | undefined => {
    const values = bands.flatMap(({ value }) => value?.sum ?? [])
    if (values.length === 0) return undefined
    return {
      sum: values.reduce((sum, value) => sum + value, 0),
      without: bands.reduce(
        (sum, { holders, value }) => sum + (value?.without ?? holders.length),
        0
      ),
    }
  })

// What the value held is at, and what it leaves out.
const heldTextOf = Effect.fnUntraced(function* (
  held: HeldValue | undefined,
  focus: FocusKind
) {
  if (held === undefined) return "No close that day"
  if (held.without === 0) return "At the day's close"
  const [one, many] = NOUN[focus]
  return `At the day's close, ${yield* count(held.without, one, many)} without one`
})

// Each 5% and 1% band's figures, with its period, then the value held.
export function BandTiles({
  bands,
  focus,
}: {
  bands: ReadonlyArray<BandSection>
  focus: FocusKind
}) {
  const held = Effect.runSync(heldValueOf(bands))
  return (
    <dl className="grid auto-cols-fr grid-flow-col divide-x divide-border rounded-md border border-border bg-background">
      {bands.map((section) => {
        const { band, date } = section
        const { figure, counted } = Effect.runSync(
          figuresOf(section, focus, held)
        )
        const period =
          date === undefined
            ? ""
            : ` · ${Effect.runSync(periodLabel(band, date))}`
        return (
          <div key={band} className="min-w-0 px-3.5 py-2.5">
            <dt className="flex items-center gap-2 text-[13px] whitespace-nowrap text-muted-foreground">
              <Swatch dot={BAND_SWATCH[focus][band]} />
              {BAND_TITLE[band]}
            </dt>
            <dd className="num text-[20px] leading-7 font-bold">{figure}</dd>
            <dd className="text-[12px] text-muted-foreground">
              {counted}
              {period}
            </dd>
          </div>
        )
      })}
      <div className="min-w-0 px-3.5 py-2.5">
        <dt className="text-[13px] whitespace-nowrap text-muted-foreground">
          Value held
        </dt>
        <dd className="num text-[20px] leading-7 font-bold">
          {held === undefined ? "—" : Effect.runSync(rupiah(held.sum))}
        </dd>
        <dd className="text-[12px] text-muted-foreground">
          {Effect.runSync(heldTextOf(held, focus))}
        </dd>
      </div>
    </dl>
  )
}

export function Band({
  band: { band, date, holders },
  day,
  focus,
  nodes,
  onSelect,
}: {
  band: BandSection
  day: WibDate | undefined
  focus: FocusKind
  // The map's, by id.
  nodes: ReadonlyMap<string, MapNode>
  onSelect: (id: string) => void
}) {
  const id = `band-${band === "5%" ? "5" : "1"}`
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3">
        <h3 id={id} className="text-[15px] font-semibold">
          {BAND_TITLE[band]}
        </h3>
        <span aria-hidden className="h-px flex-1 bg-border" />
        {date && (
          <p className="text-[13px] text-muted-foreground">
            {Effect.runSync(periodLabel(band, date))}
          </p>
        )}
      </div>
      {holders.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No {NOUN[focus][0]} in this band.
        </p>
      ) : (
        <ol aria-label={BAND_TITLE[band]} className="text-[13px]">
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={holders}>
            {(holder) => (
              <Rung
                key={`${holder.code} ${holder.holder}`}
                holder={holder}
                day={day}
                focus={focus}
                nodes={nodes}
                onSelect={onSelect}
              />
            )}
          </BoundedRows>
        </ol>
      )}
    </section>
  )
}

// A gap holder's missing side of its mark, "≥5% at month-end".
const absentText = Effect.fnUntraced(function* (
  { gap }: BandHolder,
  day: WibDate | undefined
) {
  return gap && day !== undefined
    ? `not on ${yield* dayDateLabel(day)}'s above-5% list`
    : undefined
})

// What a rung says on its second line. A crossing's other side comes first,
// and the owner's mark, which its dot has too, last: the line's end is what is
// cut off.
const detailsOf = Effect.fnUntraced(function* (
  holder: BandHolder,
  focus: FocusKind,
  owner: boolean,
  absent: string | undefined
) {
  // Never parted from its unit.
  const held = (yield* shares(holder.shares)).replaceAll(" ", "\u00a0")
  const about =
    focus === "holder"
      ? []
      : [
          holder.origin === undefined
            ? "Origin unknown"
            : ORIGIN_LABEL[holder.origin],
          holder.investorType === undefined
            ? "Type unknown"
            : KSEI_TYPE_LABELS[holder.investorType],
          `in ${yield* count(holder.stocks ?? 1, "stock", "stocks")}`,
        ]
  return [
    yield* crossingText(holder),
    ...about,
    held,
    absent,
    owner ? "Ultimate beneficial owner" : undefined,
  ]
    .filter((each) => each !== undefined)
    .join(" · ")
})

// A rung's value, its last detail, which is never cut off.
const valueText = ({ value }: BandHolder) =>
  value === undefined
    ? Effect.succeed(undefined)
    : Effect.map(
        rupiah(value),
        (figure) => ` · ${figure.replaceAll(" ", "\u00a0")}`
      )

// Cut off, and reachable in the panel's tooltip (`cutOff` in pointing.ts),
// where the panel has room for two lines; wrapped where it has less, or where
// the pointer is a finger, which no tooltip shows for.
const CUT = "min-w-0 wrap-anywhere not-pointer-coarse:@min-[26rem]:truncate"
const LINE =
  "flex flex-wrap items-baseline gap-x-2 not-pointer-coarse:@min-[26rem]:flex-nowrap"

function RungName({
  holder,
  focus,
  node,
  onSelect,
}: {
  holder: BandHolder
  focus: FocusKind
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

// A stock focus's holder, or a holder focus's stock: its %, its change under
// it, its node's dot, its name with its holder move, and its details.
function Rung({
  holder,
  day,
  focus,
  nodes,
  onSelect,
}: {
  holder: BandHolder
  day: WibDate | undefined
  focus: FocusKind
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
  const move = holder.crossing === undefined ? holder.move : undefined
  const absent = Effect.runSync(absentText(holder, day))
  const value = Effect.runSync(valueText(holder))
  const details = Effect.runSync(
    detailsOf(holder, focus, node?.owner !== undefined, absent)
  )
  return (
    <li
      {...points}
      className="data-on:bg-selected relative -mx-2 grid grid-cols-[3.75rem_1rem_minmax(0,1fr)] gap-x-2 rounded-xs px-2 py-1.5 before:absolute before:inset-y-0 before:left-21 before:w-px before:bg-border hover:bg-muted/50"
    >
      <div className="num text-right">
        <div className="text-[14px] leading-5 font-bold">
          {Effect.runSync(percentOf(holder.percentageHundredths))}
        </div>
        <ChangeUnder value={move?.percentageChange} size={percentChangeSize} />
      </div>
      <Swatch
        dot={node && Effect.runSync(dotOf(node))}
        className="relative mt-0.5"
      />
      <div className="min-w-0">
        <div className={cn(LINE, "leading-5")}>
          <RungName
            holder={holder}
            focus={focus}
            node={id}
            onSelect={onSelect}
          />
          <ShownMoveChip move={holder.shownMove} />
          {absent !== undefined && (
            <span className="text-warning shrink-0 text-[11px] font-semibold whitespace-nowrap">
              ≥5% at month-end
            </span>
          )}
        </div>
        <div className={cn(LINE, "text-[12px] text-muted-foreground")}>
          <span className="min-w-0 not-pointer-coarse:@min-[26rem]:flex">
            <span data-cut className={CUT}>
              {details}
            </span>
            {value !== undefined && (
              <span className="shrink-0 whitespace-pre-wrap">{value}</span>
            )}
          </span>
          {move?.shareChange !== undefined && (
            <span className="num shrink-0 whitespace-nowrap">
              <Delta value={move.shareChange} size={lotsChangeSize} /> lots
            </span>
          )}
        </div>
      </div>
    </li>
  )
}
