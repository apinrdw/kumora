import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KMeter } from "@/components/k/meter"
import { bookReading } from "@/lib/book-figures"
import { NONE, compact, directionTone, sign } from "@/lib/format"

import { useBookFigures, type DayStateStore } from "./day-state-store"

// Net flow as a signed rupiah figure, −8.76 B: a balance keeps its sign.
const netFlowText = Effect.fnUntraced(function* (netFlow: number) {
  return (yield* sign(netFlow)) + (yield* compact(netFlow))
})

// RVOL's meter is full at 3x, and the figure turns amber at 2x.
const RVOL_FULL = 3
const RVOL_WARN = 2

// The real ratio, past the meter's end too: 5.2x.
const rvolText = (rvol: number) => Effect.sync(() => `${rvol.toFixed(1)}x`)

/**
 * `code`'s day meters under its day figures: Net flow, coloured by its sign,
 * over a meter of the buy-aggressor share of the day's aggressor value, green
 * from the start and red for the rest. A dash and an empty meter before the
 * code's first aggressor trade, and always for an index. Beside it, RVOL over
 * a meter from 0 to 3x, amber from 2x; a dash without a baseline.
 */
export function BookMeters({
  store,
  code,
  className,
}: {
  store: DayStateStore
  code: StockCode
  className?: string | undefined
}) {
  const { netFlow, buyShare, rvol } = Effect.runSync(
    bookReading(useBookFigures(store, code))
  )
  const hot = rvol !== undefined && rvol >= RVOL_WARN
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-x-3 text-[11px] leading-4",
        className
      )}
    >
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1">
        <span className="text-muted-foreground">Net flow</span>
        <b
          aria-label="Net flow value"
          className={cn(
            "text-right font-semibold whitespace-nowrap tabular-nums",
            netFlow === undefined
              ? "text-muted-foreground"
              : Effect.runSync(directionTone(netFlow))
          )}
        >
          {netFlow === undefined ? NONE : Effect.runSync(netFlowText(netFlow))}
        </b>
        <div className="col-span-2">
          <KMeter
            label="Net flow"
            value={Math.round(buyShare ?? 0)}
            format={(value) =>
              buyShare === undefined ? "none" : `${value}% buy`
            }
            shape="split"
            none={buyShare === undefined}
          />
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1">
        <span className="text-muted-foreground">RVOL</span>
        <b
          aria-label="RVOL value"
          className={cn(
            "text-right font-semibold whitespace-nowrap tabular-nums",
            rvol === undefined && "text-muted-foreground",
            hot && "text-warning"
          )}
        >
          {rvol === undefined ? NONE : Effect.runSync(rvolText(rvol))}
        </b>
        <div className="col-span-2">
          <KMeter
            label="RVOL"
            value={
              rvol === undefined
                ? 0
                : Math.round(Math.min(rvol, RVOL_FULL) * 10) / 10
            }
            max={RVOL_FULL}
            format={() =>
              rvol === undefined ? "none" : Effect.runSync(rvolText(rvol))
            }
            shape="fill"
            none={rvol === undefined}
            warn={hot}
          />
        </div>
      </div>
    </div>
  )
}
