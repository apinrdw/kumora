// The fold of a month × day grid's older months (month-grid.tsx).
import { useState } from "react"

import { KButton } from "@/components/k/button"

// The newest months a folded grid always shows, months with nothing
// archived included.
export const RECENT_MONTHS = 6

/**
 * Which of `rows` show: those that can't fold, all of them once unfolded,
 * and the one last selected in (`hold`), so a reload that makes it foldable
 * doesn't take it, its detail and the keyboard's focus away. Folding again
 * folds that one too.
 */
export function useMonthFold<
  Row extends { readonly key: string; readonly foldable: boolean },
>(rows: ReadonlyArray<Row>) {
  const [unfolded, setUnfolded] = useState(false)
  const [held, setHeld] = useState<string>()
  const shown = unfolded
    ? rows
    : rows.filter(({ key, foldable }) => !foldable || key === held)
  const toggle = () => {
    setUnfolded(!unfolded)
    if (rows.some(({ key, foldable }) => foldable && key === held))
      setHeld(undefined)
  }
  return {
    shown,
    hold: setHeld,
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
