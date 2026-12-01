// What the admin did to each report kind's grid, kept by the page: the grid
// moves between its kind's row and the three panes' middle one.
import { useState } from "react"

import { type GridView, type GridViewState, NEW_VIEW } from "./month-fold"

export interface KindGrid {
  // Whether its kind's row is open.
  readonly open: boolean
  readonly onOpen: (open: boolean) => void
  readonly view: GridViewState
}

/** A kind's grid. */
export type KindGrids<Kind extends string = string> = (kind: Kind) => KindGrid

interface Kept {
  readonly open: boolean
  readonly view: GridView
}

const CLOSED: Kept = { open: false, view: NEW_VIEW }

/** Every kind's grid. Closing a row forgets what was selected in its grid;
 * a press in an open middle pane's grid opens its row, so a narrower page
 * still shows what it did. */
export function useKindGrids<Kind extends string>(): KindGrids<Kind> {
  const [kept, setKept] = useState<ReadonlyMap<Kind, Kept>>(new Map())
  return (kind) => {
    const { open, view } = kept.get(kind) ?? CLOSED
    const keep = (next: Kept) =>
      setKept((before) => new Map(before).set(kind, next))
    return {
      open,
      onOpen: (next) => keep(next ? { open: next, view } : CLOSED),
      view: [view, (next) => keep({ open: true, view: next })],
    }
  }
}
