// The side panel's lead around a holder or a custodian (spec
// apinrdw/kumora#1053, "Holdings summary"): what it holds, or what is held
// through it, valued and ranked.
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { percentOf } from "@/components/holder-cells"
import { CLOSES_NOT_READ, uncountedText } from "@/lib/close-texts"
import { count, listed, plain, rupiah } from "@/lib/format"
import type { FocusView } from "@/lib/investor-harbor"
import {
  type HoldingsSummary as Summary,
  holdingsSummaryOf,
} from "@/lib/investor-harbor-summary"
import { dayDateLabel } from "@/lib/stock-page-display"

type Around = FocusView & { readonly kind: "holder" | "custodian" }

function Figure({
  term,
  figure,
  note,
}: {
  term: string
  figure: string
  note: string
}) {
  return (
    <div className="min-w-0 px-3.5 py-2.5">
      <dt className="text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
        {term}
      </dt>
      <dd className="num text-[20px] leading-7 font-bold">{figure}</dd>
      {/* Wrapped on a phone, where each figure is a third of its width. */}
      <dd className="text-[12px] text-muted-foreground md:truncate">{note}</dd>
    </div>
  )
}

// The close the value is at, or why there is none.
const valueNote = (
  { value, unvalued }: Summary,
  day: WibDate | undefined
): Effect.Effect<string> => {
  if (day !== undefined && value !== undefined)
    return Effect.map(dayDateLabel(day), (on) => `At the close of ${on}`)
  if (unvalued === "not read") return Effect.succeed("Closes not read")
  if (unvalued.splitHeld.length === 0)
    return Effect.succeed("No close that day")
  return Effect.succeed(
    unvalued.noClose.length === 0
      ? "Split or bonus held"
      : "No close, or split or bonus held"
  )
}

// Why some holdings have no value, each reason with its stocks.
const unvaluedText = Effect.fnUntraced(function* (
  { holdings, without, unvalued }: Summary,
  on: string
) {
  if (unvalued === "not read") return CLOSES_NOT_READ
  const { noClose, splitHeld } = unvalued
  const reasons: Array<string> = []
  if (noClose.length > 0)
    reasons.push(
      `${yield* listed(noClose)} ${noClose.length === 1 ? "has" : "have"} no close ${on}`
    )
  if (splitHeld.length > 0)
    reasons.push(
      `${splitHeld.length === 1 ? "a split or bonus issue" : "splits or bonus issues"} of ${yield* listed(splitHeld)} ${splitHeld.length === 1 ? "is" : "are"} held, not yet applied`
    )
  return `${without} of ${holdings} holdings ${without === 1 ? "has" : "have"} no value: ${reasons.join("; ")}.`
})

// The value, at the day's close, and the stocks.
function Figures({
  focus,
  summary,
  day,
}: {
  focus: Around
  summary: Summary
  day: WibDate | undefined
}) {
  const value =
    summary.value === undefined ? "—" : Effect.runSync(rupiah(summary.value))
  const at = Effect.runSync(valueNote(summary, day))
  const stocks = Effect.runSync(plain(summary.stocks))
  if (focus.kind === "custodian")
    return (
      <>
        <Figure term="Value through it" figure={value} note={at} />
        <Figure
          term="Stocks"
          figure={stocks}
          note={Effect.runSync(count(summary.holders, "holder", "holders"))}
        />
        <Figure
          term="Holdings"
          figure={Effect.runSync(plain(summary.holdings))}
          note="Holder-and-stock pairs"
        />
      </>
    )
  const { above, largest } = summary
  return (
    <>
      <Figure term="Value held" figure={value} note={at} />
      <Figure term="Stocks" figure={stocks} note={`${above} at 5% or more`} />
      {largest !== undefined && (
        <Figure
          term="Largest stake"
          figure={Effect.runSync(percentOf(largest.percentageHundredths))}
          note={largest.code}
        />
      )}
    </>
  )
}

// The largest by value: a holder's stocks, or the holders through a
// custodian, each with its stocks there.
function Ranked({ focus, summary }: { focus: Around; summary: Summary }) {
  if (summary.ranked.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
        {focus.kind === "custodian"
          ? "Largest holders by value"
          : "Largest stakes by value"}
      </h4>
      <ol className="flex flex-col">
        {summary.ranked.map(({ key, name, codes, value }, at) => {
          const stocks = codes.join(" ")
          const [first, second]: [ReactNode, ReactNode] =
            focus.kind === "custodian" ? [name, stocks] : [stocks, name]
          return (
            <li
              key={key}
              className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-x-2 py-1 text-[13px]"
            >
              <span className="num text-muted-foreground">{at + 1}</span>
              <span className="truncate">
                <span className="font-semibold">{first}</span>{" "}
                <span className="text-muted-foreground">{second}</span>
              </span>
              <span className="num">{Effect.runSync(rupiah(value))}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function HoldingsSummary({
  focus,
  day,
}: {
  focus: Around
  day: WibDate | undefined
}) {
  const summary = Effect.runSync(holdingsSummaryOf(focus))
  const on =
    day === undefined ? "that day" : `on ${Effect.runSync(dayDateLabel(day))}`
  return (
    <section aria-labelledby="holdings-summary" className="flex flex-col gap-2">
      <h3 id="holdings-summary" className="text-[15px] font-semibold">
        Holdings summary
      </h3>
      <p className="text-[13px] text-muted-foreground">
        {focus.kind === "custodian"
          ? "The above-5% holders holding through it."
          : "Its stakes in both bands."}
      </p>
      <dl className="grid auto-cols-fr grid-flow-col divide-x divide-border rounded-md border border-border bg-background">
        <Figures focus={focus} summary={summary} day={day} />
      </dl>
      <Ranked focus={focus} summary={summary} />
      {summary.without > 0 && (
        // Decision: a stake is valued at the as-of day's close, and no other
        // (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
        <p className="text-[12px] text-muted-foreground">
          {Effect.runSync(unvaluedText(summary, on))}
        </p>
      )}
      {summary.uncounted.map(([code, exDate]) => (
        <p key={code} className="text-[12px] text-muted-foreground">
          {Effect.runSync(uncountedText(exDate, code))}
        </p>
      ))}
    </section>
  )
}
