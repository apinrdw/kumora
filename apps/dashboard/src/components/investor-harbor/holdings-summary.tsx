// The side panel's lead around a holder or a custodian (spec
// apinrdw/kumora#1053, "Holdings summary"): what it holds, or what is held
// through it, valued and ranked.
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { percentOf } from "@/components/stocks/holder-cells"
import { count, plain, rupiah } from "@/lib/format"
import type { FocusView } from "@/lib/investor-harbor"
import {
  type HoldingsSummary as Summary,
  holdingsSummaryOf,
} from "@/lib/investor-harbor-summary"
import { dayDateLabel } from "@/lib/stock-page-display"

type Around = FocusView & { readonly kind: "holder" | "custodian" }

// "A, B and C".
const listed = (items: ReadonlyArray<string>) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`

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
      {/* Wrapped on a phone, whose tiles are a third of its width. */}
      <dd className="text-[12px] text-muted-foreground md:truncate">{note}</dd>
    </div>
  )
}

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
  const at =
    day === undefined || summary.value === undefined
      ? "No close that day"
      : `At the close of ${Effect.runSync(dayDateLabel(day))}`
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
  const stakes = focus.bands.flatMap(({ holders }) => holders)
  const above = focus.bands.find(({ band }) => band === "5%")?.holders.length
  const largest = stakes.reduce<(typeof stakes)[number] | undefined>(
    (most, stake) =>
      most === undefined ||
      stake.percentageHundredths > most.percentageHundredths
        ? stake
        : most,
    undefined
  )
  return (
    <>
      <Figure term="Value held" figure={value} note={at} />
      <Figure
        term="Stocks"
        figure={stocks}
        note={`${above ?? 0} at 5% and above`}
      />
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
// custodian, each with its stock.
function Ranked({ focus, summary }: { focus: Around; summary: Summary }) {
  if (summary.ranked.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
        Largest stakes by value
      </h4>
      <ol className="flex flex-col">
        {summary.ranked.map(({ key, name, code, value }, at) => {
          const [first, second]: [ReactNode, ReactNode] =
            focus.kind === "custodian" ? [name, code] : [code, name]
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
              <span className="num">
                {value === undefined ? "—" : Effect.runSync(rupiah(value))}
              </span>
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
          {`${summary.without} of ${summary.holdings} holdings ${summary.without === 1 ? "has" : "have"} no value: ${listed(summary.unvalued)} ${summary.unvalued.length === 1 ? "has" : "have"} no close ${on}.`}
        </p>
      )}
    </section>
  )
}
