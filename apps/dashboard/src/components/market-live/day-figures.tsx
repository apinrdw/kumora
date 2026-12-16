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

// A price tinted against the previous close: neutral without one.
const tinted = Effect.fnUntraced(function* (
  figure: number | undefined,
  previousClose: number | undefined
): Effect.fn.Return<FigureText> {
  if (figure === undefined) return NO_FIGURE
  return {
    text: yield* price(figure),
    tone: yield* priceTone(figure, previousClose),
  }
})

// A day total, compact and untinted.
const total = (figure: number) =>
  Effect.map(compact(figure), (text): FigureText => ({ text, tone: undefined }))

// One figure of the grid: its label and how it reads a code's Day state,
// none before the code's first, and its VWAP.
interface GridFigure {
  readonly label: string
  readonly read: (
    state: DayState | undefined,
    vwap: number | undefined
  ) => Effect.Effect<FigureText>
}

// A figure of the Day state alone: a dash before the code's first.
const ofState =
  (read: (state: DayState) => Effect.Effect<FigureText>) =>
  (state: DayState | undefined) =>
    state === undefined ? Effect.succeed(NO_FIGURE) : read(state)

// A watched book's grid, two columns at a time: Open/High, Low/Prev,
// VWAP/Val, Vol/Freq. VWAP, from the code's book figures, shows to the
// rupiah, a dash before its first trade; trades can come before the code's
// first Day state, and VWAP shows then too, neutral.
export const WATCHED_GRID: ReadonlyArray<GridFigure> = [
  {
    label: "Open",
    read: ofState((state) => tinted(state.open, state.previousClose)),
  },
  {
    label: "High",
    read: ofState((state) => tinted(state.high, state.previousClose)),
  },
  {
    label: "Low",
    read: ofState((state) => tinted(state.low, state.previousClose)),
  },
  {
    label: "Prev",
    read: ofState((state) =>
      state.previousClose === undefined
        ? Effect.succeed(NO_FIGURE)
        : Effect.map(price(state.previousClose), (text): FigureText => ({
            text,
            tone: undefined,
          }))
    ),
  },
  {
    label: "VWAP",
    read: (state, vwap) =>
      tinted(
        vwap === undefined ? undefined : Math.round(vwap),
        state?.previousClose
      ),
  },
  { label: "Val", read: ofState((state) => total(state.value)) },
  { label: "Vol", read: ofState((state) => total(state.volume)) },
  { label: "Freq", read: ofState((state) => total(state.frequency)) },
]

// The Order book's grid: a watched book's, then Last, which a watched book
// keeps in its header instead.
export const ORDER_BOOK_GRID: ReadonlyArray<GridFigure> = [
  ...WATCHED_GRID,
  {
    label: "Last",
    read: ofState((state) => tinted(state.last, state.previousClose)),
  },
]

// A code's day figures as `grid` lays them out.
export const dayFigures = Effect.fnUntraced(function* (
  state: DayState | undefined,
  vwap: number | undefined,
  grid: ReadonlyArray<GridFigure>
) {
  const figures: Array<DayFigure> = []
  for (const { label, read } of grid)
    figures.push({ label, ...(yield* read(state, vwap)) })
  return figures
})

/**
 * `code`'s day figures from its Day state and its book figures, live, as
 * label/value pairs: 3 columns from 17rem, which a 20rem watched book
 * gives, 2 from 12rem, else 1, the widths the widest figures need
 * ("1,888.88 B" for Val). A value's column never narrows past its figure.
 * `withLast` adds Last, which a watched book keeps in its header
 * instead. `none` shows every figure as a dash: a watched book on a
 * recorded day, which stays live only.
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
      none ? undefined : vwap,
      withLast ? ORDER_BOOK_GRID : WATCHED_GRID
    )
  )
  return (
    <div className={cn("@container/figures", className)}>
      <dl
        aria-label="Day figures"
        className="grid grid-cols-[auto_minmax(max-content,1fr)] gap-x-1.5 gap-y-px text-[11px] leading-4 @[12rem]/figures:grid-cols-[repeat(2,auto_minmax(max-content,1fr))] @[17rem]/figures:grid-cols-[repeat(3,auto_minmax(max-content,1fr))]"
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
