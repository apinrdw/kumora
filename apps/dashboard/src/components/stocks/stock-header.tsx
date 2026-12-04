// The Stock page header (spec apinrdw/kumora#925, variant A): the stock's
// code and issuer name, then its last close, the change over the Range and
// a Recorded pill, with the stock picker beside them.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { Delta } from "@/components/k/delta"
import { KStatusPill } from "@/components/k/status-pill"
import type { RangeQuote } from "@/lib/broker-inventory"
import { dayLabel, price } from "@/lib/format"

export function StockHeader({
  code,
  issuerName,
  quote,
  picker,
}: {
  code: StockCode
  issuerName: string | undefined
  // The Range's figures and how the Range reads ("3M", "the range"), on
  // Broker inventory only: Holdings has no Range and reads no candles, so
  // its header shows the code and issuer name alone.
  quote: { range: string; figures: RangeQuote | undefined } | undefined
  picker: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-bold">{code}</span>{" "}
          {issuerName && (
            <span className="text-[15px] font-medium text-muted-foreground">
              {issuerName}
            </span>
          )}
        </h1>
        {quote && <Quote range={quote.range} figures={quote.figures} />}
      </div>
      {picker}
    </header>
  )
}

function Quote({
  range,
  figures,
}: {
  range: string
  figures: RangeQuote | undefined
}) {
  if (figures === undefined)
    return (
      <p className="text-[13px] text-muted-foreground">
        No close recorded over {range}.
      </p>
    )
  return (
    <div
      role="group"
      aria-label="Last close"
      className="num flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground"
    >
      <span className="text-xl leading-7 font-semibold text-foreground">
        {Effect.runSync(price(figures.close))}
      </span>
      <Delta value={figures.change} />
      <span>over {range}</span>
      <KStatusPill
        status="recorded"
        detail={Effect.runSync(dayLabel(figures.day))}
        className="self-center"
      />
    </div>
  )
}
