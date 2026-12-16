import type { DayState, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment } from "react"

import { bookReading } from "@/lib/book-figures"
import { compact, price } from "@/lib/format"

import {
  useBookFigures,
  useDayState,
  type DayStateStore,
} from "./day-state-store"
import { priceTone } from "./price-tone"

const NONE = "—"

interface DayFigure {
  readonly label: string
  readonly text: string
  // A colour token for a price read against the previous close.
  readonly tone: string | undefined
}

const LABELS = ["Open", "High", "Low", "Prev", "VWAP", "Val", "Vol", "Freq"]

// A code's day figures as the books' grid reads them, two columns at a
// time: Open/High, Low/Prev, VWAP/Val, Vol/Freq, and Last on the Order book.
// VWAP, from the code's book figures, shows to the rupiah, a dash before
// its first trade. No Day state yet: dashes.
export const dayFigures = (
  state: DayState | undefined,
  vwap: number | undefined,
  withLast: boolean
) =>
  Effect.sync((): ReadonlyArray<DayFigure> => {
    const labels = withLast ? [...LABELS, "Last"] : LABELS
    if (state === undefined)
      return labels.map((label) => ({ label, text: NONE, tone: undefined }))
    const tinted = (label: string, figure: number | undefined) =>
      figure === undefined
        ? { label, text: NONE, tone: undefined }
        : {
            label,
            text: Effect.runSync(price(figure)),
            tone: Effect.runSync(priceTone(figure, state.previousClose)),
          }
    const total = (label: string, figure: number) => ({
      label,
      text: Effect.runSync(compact(figure)),
      tone: undefined,
    })
    const previous = state.previousClose
    return [
      tinted("Open", state.open),
      tinted("High", state.high),
      tinted("Low", state.low),
      {
        label: "Prev",
        text: previous === undefined ? NONE : Effect.runSync(price(previous)),
        tone: undefined,
      },
      tinted("VWAP", vwap === undefined ? undefined : Math.round(vwap)),
      total("Val", state.value),
      total("Vol", state.volume),
      total("Freq", state.frequency),
      ...(withLast ? [tinted("Last", state.last)] : []),
    ]
  })

/**
 * `code`'s day figures from its Day state and book figures, live, as
 * label/value pairs: 3 columns, or 2 in a container narrower than 15rem,
 * like Market Ocean's 217 px book column. `withLast` adds Last, which a
 * watched book keeps in its header instead.
 */
export function DayFigures({
  store,
  code,
  withLast = false,
  className,
}: {
  store: DayStateStore
  code: StockCode
  withLast?: boolean
  className?: string | undefined
}) {
  const state = useDayState(store, code)
  const { vwap } = Effect.runSync(bookReading(useBookFigures(store, code)))
  return (
    <div className={cn("@container/figures", className)}>
      <dl
        aria-label="Day figures"
        className="grid grid-cols-[repeat(2,auto_minmax(0,1fr))] gap-x-1.5 gap-y-px text-[11px] leading-4 @[15rem]/figures:grid-cols-[repeat(3,auto_minmax(0,1fr))]"
      >
        {Effect.runSync(dayFigures(state, vwap, withLast)).map((figure) => (
          <Fragment key={figure.label}>
            <dt className="text-muted-foreground">{figure.label}</dt>
            <dd
              className={cn(
                "text-right font-semibold whitespace-nowrap tabular-nums",
                figure.text === NONE ? "text-muted-foreground" : figure.tone
              )}
            >
              {figure.text}
            </dd>
          </Fragment>
        ))}
      </dl>
    </div>
  )
}
