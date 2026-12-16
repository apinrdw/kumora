import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { KMeter } from "@/components/k/meter"
import { readBookFigures } from "@/lib/book-figures"
import { NONE, compact, directionTone, sign } from "@/lib/format"

import { useBookFigures, type BookFiguresStore } from "./book-figures-store"

// Net flow as a signed rupiah figure, −8.76 B.
// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
const netFlowText = Effect.fnUntraced(function* (netFlow: number) {
  return (yield* sign(netFlow)) + (yield* compact(netFlow))
})

// RVOL's meter is full at 3x, and the figure turns amber at 2x.
const RVOL_FULL = 3
const RVOL_WARN = 2

// The real ratio, past the meter's end too: 5.2x.
const rvolText = (rvol: number) => Effect.sync(() => `${rvol.toFixed(1)}x`)

/**
 * A bar under its label and value, as the books show their meters: the value
 * right-aligned in `tone`, or a muted dash with no figure.
 */
export function LabelledBar({
  label,
  value,
  tone,
  children,
}: {
  label: string
  value: string | undefined
  tone: string | undefined
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 text-[11px] leading-4">
      <span className="text-muted-foreground">{label}</span>
      <b
        aria-label={`${label} value`}
        className={cn(
          "text-right font-semibold whitespace-nowrap tabular-nums",
          value === undefined ? "text-muted-foreground" : tone
        )}
      >
        {value ?? NONE}
      </b>
      <div className="col-span-2">{children}</div>
    </div>
  )
}

/**
 * `code`'s day meters under its day figures: Net flow, coloured by its sign,
 * over a meter of the buy-aggressor share of the day's aggressor value, green
 * from the start and red for the rest. A dash and an empty meter before the
 * code's first aggressor trade, and always for an index. Beside it, RVOL over
 * a meter from 0 to 3x, amber from 2x; a dash without a baseline. `none`
 * shows no figure at all: a watched book on a recorded day, which stays
 * live only.
 */
export function BookMeters({
  store,
  code,
  none = false,
  className,
}: {
  store: BookFiguresStore
  code: StockCode
  none?: boolean
  className?: string | undefined
}) {
  const figures = useBookFigures(store, code)
  const { netFlow, buyShare, rvol } = Effect.runSync(
    readBookFigures(none ? undefined : figures)
  )
  const hot = rvol !== undefined && rvol >= RVOL_WARN
  // Side by side from 16rem, which "Net flow +1,958.95 B" needs beside RVOL;
  // narrower, one over the other.
  return (
    <div className={cn("@container/meters", className)}>
      <div className="grid gap-x-3 gap-y-1.5 @[16rem]/meters:grid-cols-2">
        <LabelledBar
          label="Net flow"
          value={
            netFlow === undefined
              ? undefined
              : Effect.runSync(netFlowText(netFlow))
          }
          tone={
            netFlow === undefined
              ? undefined
              : Effect.runSync(directionTone(netFlow))
          }
        >
          <KMeter
            label="Net flow"
            value={Math.round(buyShare ?? 0)}
            format={(value) =>
              buyShare === undefined ? "none" : `${value}% buy`
            }
            shape="split"
            none={buyShare === undefined}
          />
        </LabelledBar>
        <LabelledBar
          label="RVOL"
          value={
            rvol === undefined ? undefined : Effect.runSync(rvolText(rvol))
          }
          tone={hot ? "text-warning" : undefined}
        >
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
        </LabelledBar>
      </div>
    </div>
  )
}
