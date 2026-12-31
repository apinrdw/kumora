import type { Candle } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Suspense } from "react"

import { Delta } from "@/components/k/delta"
import { NONE, price } from "@/lib/format"
import { dayRangeOf, type IhsgClose, type Part } from "@/lib/market-summary"

import { IhsgLine } from "./ihsg-line-file"
import { LeadFigure } from "./lead-figure"
import { HeldPlace, WAITING } from "./summary-section"

// IHSG's points moved, without a direction: Delta's triangle gives it.
const points = (n: number) => price(Math.abs(n))

function Move({ change, changePercent }: IhsgClose) {
  if (change === undefined)
    return <span>No close kept for the trading day before</span>
  return (
    <>
      <Delta value={changePercent} />
      <Delta value={change} size={points} />
    </>
  )
}

function DayRange({ candles }: { candles: ReadonlyArray<Candle> }) {
  const range = Effect.runSync(dayRangeOf(candles))
  if (range === undefined) return null
  return (
    <span className="num">
      High {Effect.runSync(price(range.high))} · Low{" "}
      {Effect.runSync(price(range.low))}
    </span>
  )
}

/**
 * IHSG's close on the day, its change from the trading day before, and, from
 * the recorded day's candles, its high, low and 1-minute line. `line` is
 * undefined while they load and empty on a day that recorded none.
 */
export function IhsgSection({
  part,
  line,
}: {
  part: Part<IhsgClose>
  line?: ReadonlyArray<Candle> | undefined
}) {
  const close = part.state === "ready" ? part.value : undefined
  const previous =
    close?.change === undefined ? undefined : close.close - close.change
  const chart = "h-80 min-[160rem]:h-auto min-[160rem]:min-h-40"
  return (
    <section
      aria-labelledby="summary-ihsg"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      <LeadFigure
        id="summary-ihsg"
        title="IHSG"
        note="IDX Composite"
        figure={close === undefined ? NONE : Effect.runSync(price(close.close))}
      >
        {close === undefined ? WAITING.unavailable : <Move {...close} />}
        {line !== undefined && <DayRange candles={line} />}
      </LeadFigure>
      {line?.length === 0 ? (
        <HeldPlace className={cn(chart, "min-[160rem]:flex-1")}>
          No 1-minute line for this day
        </HeldPlace>
      ) : (
        <div className={cn(chart, "min-[160rem]:flex-1")}>
          {line !== undefined && (
            <Suspense fallback={null}>
              <IhsgLine candles={line} previous={previous} />
            </Suspense>
          )}
        </div>
      )}
    </section>
  )
}
