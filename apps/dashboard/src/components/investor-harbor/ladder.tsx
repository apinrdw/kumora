// The side panel's bands (spec apinrdw/kumora#790, "Side panel"): a tile of
// each, and the period its report is of.
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { percentOf } from "@/components/stocks/holder-cells"
import { count, plain, rupiah } from "@/lib/format"
import type { BandSection } from "@/lib/investor-harbor"
import { BAND_TITLE } from "@/lib/investor-harbor-graph"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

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
