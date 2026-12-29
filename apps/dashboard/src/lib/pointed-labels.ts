// What the day profiles' columns write at the pointed price's row, and where:
// its own lots, Delta and TPO, each clear of its column's bar where there is
// room.
import { Effect } from "effect"

import type { PointedFigures, ProfileColumn } from "./day-profiles"
import {
  direction,
  lots,
  lotsTight,
  sign,
  signed,
  type Direction,
} from "./format"

// A figure in full, and shorter for a column too narrow for it.
interface PointedLabel {
  readonly full: string
  readonly tight: string
  readonly tone: Direction
}

// The figures of a price that traded, in each column.
export const pointedLabels = Effect.fnUntraced(function* ({
  lots: traded,
  delta,
  tpos,
}: NonNullable<PointedFigures["traded"]>) {
  const labels: Record<ProfileColumn, PointedLabel> = {
    volume: {
      full: yield* lots(traded),
      tight: yield* lotsTight(traded),
      tone: "flat",
    },
    delta: {
      full: yield* signed(delta),
      tight: (yield* sign(delta)) + (yield* lotsTight(Math.abs(delta))),
      tone: yield* direction(delta),
    },
    tpo: { full: String(tpos), tight: String(tpos), tone: "flat" },
  }
  return labels
})

// The px left of a label in its column, which keep the column's edge clear, and
// between a label and what it stands beside.
const LEFT_PX = 5
const APART_PX = 3

// Where a label may stand in a column `width` px wide: `side` of `at`, px from
// the column's left edge, a bar's end or the Delta column's middle line.
export interface LabelPlace {
  readonly width: number
  readonly at: number
  readonly side: "left" | "right"
}

// Which of a label's two texts, `full` and `tight` px wide, a column shows, and
// its left edge there: the full one wherever the column can hold it, moved back
// over what it stands beside when there is no room past that.
export const placeLabel = (
  { width, at, side }: LabelPlace,
  { full, tight }: { readonly full: number; readonly tight: number }
) =>
  Effect.sync(() => {
    const text: "full" | "tight" = full <= width - LEFT_PX ? "full" : "tight"
    const long = text === "full" ? full : tight
    const left = side === "left" ? at - APART_PX - long : at + APART_PX
    return { text, left: Math.max(LEFT_PX, Math.min(width - long, left)) }
  })
