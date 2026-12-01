// The fold of a month × day grid's older months (month-grid.tsx).
import { useState } from "react"

import { KButton } from "@/components/k/button"

// The newest months a folded grid always shows, months with nothing
// archived included.
export const RECENT_MONTHS = 6

/** What an admin did to a grid. */
export interface GridView {
  // By position (row, cell index), not by the cell's value, so a cell stays
  // selected when the page reloads its data.
  readonly selected: { readonly row: string; readonly index: number } | null
  readonly unfolded: boolean
  // The row last selected in: a reload that makes it foldable doesn't take
  // it, its detail and the keyboard's focus away.
  readonly held: string | null
}

export const NEW_VIEW: GridView = {
  selected: null,
  unfolded: false,
  held: null,
}

export type GridViewState = readonly [
  view: GridView,
  onView: (next: GridView) => void,
]

/**
 * Which of `rows` show: those that can't fold, all of them once unfolded,
 * and the held one. Folding again folds that one too. The grid keeps its own
 * view unless it is `given` one, which outlives it.
 */
export function useMonthFold<
  Row extends { readonly key: string; readonly foldable: boolean },
>(rows: ReadonlyArray<Row>, given: GridViewState | undefined) {
  const own = useState(NEW_VIEW)
  const [view, onView] = given ?? own
  const { unfolded, held } = view
  const shown = unfolded
    ? rows
    : rows.filter(({ key, foldable }) => !foldable || key === held)
  const toggle = () =>
    onView({
      ...view,
      unfolded: !unfolded,
      held: rows.some(({ key, foldable }) => foldable && key === held)
        ? null
        : held,
    })
  return {
    shown,
    view,
    onView,
    fold: {
      unfolded,
      hidden: rows.length - shown.length,
      foldable: rows.filter(({ foldable }) => foldable).length,
      onToggle: toggle,
    },
  }
}

export function MonthFoldButton({
  fold: { unfolded, hidden, foldable, onToggle },
}: {
  fold: ReturnType<typeof useMonthFold>["fold"]
}) {
  if (unfolded ? foldable === 0 : hidden === 0) return null
  return (
    <KButton
      variant="ghost"
      size="sm"
      className="self-start"
      onClick={onToggle}
    >
      {unfolded
        ? `Show the last ${RECENT_MONTHS} months`
        : `Show earlier months (${hidden})`}
    </KButton>
  )
}
