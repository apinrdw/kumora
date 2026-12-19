import { Effect } from "effect"

import { Delta } from "@/components/k/delta"
import { price } from "@/lib/format"
import type { IhsgClose, Part } from "@/lib/market-summary"

import { SummarySection } from "./summary-section"

// IHSG's points moved, without a direction: Delta's triangle gives it.
const points = (n: number) => price(Math.abs(n))

/** IHSG's close on the day, and its change from the trading day before. */
export function IhsgSection({ part }: { part: Part<IhsgClose> }) {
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
        </div>
      )}
    </SummarySection>
  )
}
