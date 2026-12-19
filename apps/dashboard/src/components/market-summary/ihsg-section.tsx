import type { Candle } from "@workspace/relay"
import { Effect } from "effect"

import { Delta } from "@/components/k/delta"
import { price } from "@/lib/format"
import type { IhsgClose, Part } from "@/lib/market-summary"

import { IhsgLine } from "./ihsg-line"
import { SummarySection } from "./summary-section"

// IHSG's points moved, without a direction: Delta's triangle gives it.
const points = (n: number) => price(Math.abs(n))

/**
 * IHSG's close on the day, its change from the trading day before, and its
 * 1-minute line once the recorded day's candles load.
 */
export function IhsgSection({
  part,
  line,
}: {
  part: Part<IhsgClose>
  line?: ReadonlyArray<Candle> | undefined
}) {
  return (
    <SummarySection id="ihsg" title="IHSG" note="IDX Composite" part={part}>
      {({ close, change, changePercent }) => (
        <div className="flex flex-col gap-1">
          <div className="num text-[28px] leading-[34px] font-[650]">
            {Effect.runSync(price(close))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <Delta value={changePercent} />
            {change !== undefined && <Delta value={change} size={points} />}
            {change === undefined && (
              <span className="text-muted-foreground">
                No close kept for the trading day before
              </span>
            )}
          </div>
          {line !== undefined && line.length > 0 && <IhsgLine candles={line} />}
        </div>
      )}
    </SummarySection>
  )
}
