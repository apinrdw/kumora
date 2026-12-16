import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KMeter } from "@/components/k/meter"
import { bookReading } from "@/lib/book-figures"
import { compact, directionTone, sign } from "@/lib/format"

import { useBookFigures, type DayStateStore } from "./day-state-store"

const NONE = "—"

// Net flow as a signed rupiah figure, −8.76 B: a balance keeps its sign.
const netFlowText = (netFlow: number) =>
  Effect.runSync(
    Effect.map(
      Effect.all([sign(netFlow), compact(netFlow)]),
      ([glyph, figure]) => glyph + figure
    )
  )

/**
 * `code`'s day meters under its day figures: Net flow, coloured by its sign,
 * over a meter of the buy-aggressor share of the day's aggressor value, green
 * from the start and red for the rest. A dash and an empty meter before the
 * code's first aggressor trade, and always for an index.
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
  const { netFlow, buyShare } = Effect.runSync(
    bookReading(useBookFigures(store, code))
  )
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
          {netFlow === undefined ? NONE : netFlowText(netFlow)}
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
    </div>
  )
}
