import type { DayState, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment } from "react"

import { readBookFigures } from "@/lib/book-figures"
import { NONE, compact, price } from "@/lib/format"

import { useBookFigures, type BookFiguresStore } from "./book-figures-store"
import { useDayState, type DayStateStore } from "./day-state-store"
import { priceTone } from "./price-tone"

interface DayFigure {
  readonly label: string
  readonly text: string
  // A colour token for a price read against the previous close.
  readonly tone: string | undefined
}

type FigureText = Omit<DayFigure, "label">

const NO_FIGURE: FigureText = { text: NONE, tone: undefined }

// A price tinted against the previous close.
const tinted = Effect.fnUntraced(function* (
  figure: number | undefined,
  state: DayState
): Effect.fn.Return<FigureText> {
  if (figure === undefined) return NO_FIGURE
  return {
    text: yield* price(figure),
    tone: yield* priceTone(figure, state.previousClose),
  }
})

// A day total, compact and untinted.
const total = (figure: number) =>
  Effect.map(compact(figure), (text): FigureText => ({ text, tone: undefined }))

// One figure of the grid: its label and how it reads a code's Day state and
// VWAP.
interface GridFigure {
  readonly label: string
  readonly read: (
    state: DayState,
    vwap: number | undefined
  ) => Effect.Effect<FigureText>
}

// A watched book's grid, two columns at a time: Open/High, Low/Prev,
// VWAP/Val, Vol/Freq. VWAP, from the code's book figures, shows to the
// rupiah, a dash before its first trade.
export const WATCHED_GRID: ReadonlyArray<GridFigure> = [
  { label: "Open", read: (state) => tinted(state.open, state) },
  { label: "High", read: (state) => tinted(state.high, state) },
  { label: "Low", read: (state) => tinted(state.low, state) },
  {
    label: "Prev",
    read: (state) =>
      state.previousClose === undefined
        ? Effect.succeed(NO_FIGURE)
        : Effect.map(price(state.previousClose), (text): FigureText => ({
            text,
            tone: undefined,
          })),
  },
  {
    label: "VWAP",
    read: (state, vwap) =>
      tinted(vwap === undefined ? undefined : Math.round(vwap), state),
  },
  { label: "Val", read: (state) => total(state.value) },
  { label: "Vol", read: (state) => total(state.volume) },
  { label: "Freq", read: (state) => total(state.frequency) },
]

// The Order book's grid: a watched book's, then Last, which a watched book
// keeps in its header instead.
export const ORDER_BOOK_GRID: ReadonlyArray<GridFigure> = [
  ...WATCHED_GRID,
  { label: "Last", read: (state) => tinted(state.last, state) },
]

// A code's day figures as `grid` lays them out; no Day state yet: dashes.
export const dayFigures = Effect.fnUntraced(function* (
  state: DayState | undefined,
  vwap: number | undefined,
  grid: ReadonlyArray<GridFigure>
) {
  const figures: Array<DayFigure> = []
  for (const { label, read } of grid)
    figures.push({
      label,
      ...(state === undefined ? NO_FIGURE : yield* read(state, vwap)),
    })
  return figures
})

/**
 * `code`'s day figures from its Day state and its book figures, live, as
 * label/value pairs: 3 columns, or 2 in a container narrower than 15rem,
 * like Market Ocean's 217 px book column. `withLast` adds Last, which a
 * watched book keeps in its header instead. `none` shows every figure as a
 * dash: a watched book on a recorded day, which stays live only.
 */
export function DayFigures({
  dayStates,
  bookFigures,
  code,
  withLast = false,
  none = false,
  className,
}: {
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  code: StockCode
  withLast?: boolean
  none?: boolean
  className?: string | undefined
}) {
  const state = useDayState(dayStates, code)
  const { vwap } = Effect.runSync(
    readBookFigures(useBookFigures(bookFigures, code))
  )
  const figures = Effect.runSync(
    dayFigures(
      none ? undefined : state,
      vwap,
      withLast ? ORDER_BOOK_GRID : WATCHED_GRID
    )
  )
  return (
    <div className={cn("@container/figures", className)}>
      <dl
        aria-label="Day figures"
        className="grid grid-cols-[repeat(2,auto_minmax(0,1fr))] gap-x-1.5 gap-y-px text-[11px] leading-4 @[15rem]/figures:grid-cols-[repeat(3,auto_minmax(0,1fr))]"
      >
        {figures.map((figure) => (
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
