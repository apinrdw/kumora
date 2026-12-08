// Where the Broker inventory chart's Avg line labels go (spec
// apinrdw/kumora#938, "Avg lines"): each against the price axis at its
// line's price, none over another.
import { Effect } from "effect"

import { stackApart } from "@/lib/line-tags"

// A label is this many px tall, has this many px each side of its text,
// and a column of labels this many px between it and the next.
export const LABEL_HEIGHT = 17
export const LABEL_PADDING = 4
const COLUMN_GAP = 2

// One Avg line's label: its line's y in the pane, its whole text
// (`AK [F] avg buy 1,245`) and its compact one (`AK [F] B 1,245`).
interface AvgLabelText {
  readonly y: number
  readonly full: string
  readonly compact: string
}

// A label's box in the pane, its text right-aligned `LABEL_PADDING` inside
// it and centred on `y`.
export interface LabelBox {
  readonly text: string
  readonly left: number
  readonly right: number
  readonly y: number
}

interface AvgLabelLayout {
  // The labels drawn, by their index in the labels given.
  readonly shown: ReadonlyArray<LabelBox & { readonly label: number }>
  // The `+N more` marker for the labels left out, if any are.
  readonly more: LabelBox | undefined
}

/**
 * Where each label goes in a `width` × `height` pane, by `measure`'s text
 * widths: stacked apart in columns from the pane's right edge.
 */
export const layoutAvgLabels = Effect.fnUntraced(function* (
  pane: { readonly width: number; readonly height: number },
  labels: ReadonlyArray<AvgLabelText>,
  measure: (text: string) => number
) {
  const placed = yield* stackApart(
    labels.map(({ y }) => y),
    { gap: LABEL_HEIGHT, top: 0, bottom: pane.height }
  )
  const widths = labels.map(({ full }) => measure(full) + 2 * LABEL_PADDING)
  const widest: Array<number> = []
  widths.forEach((width, at) => {
    const column = placed[at]?.column ?? 0
    widest[column] = Math.max(widest[column] ?? 0, width)
  })
  const rights = [pane.width]
  for (const width of widest)
    rights.push((rights.at(-1) ?? 0) - width - COLUMN_GAP)
  return {
    shown: labels.map(({ full }, label) => {
      const { column, y } = placed[label] ?? { column: 0, y: 0 }
      const right = rights[column] ?? 0
      return { label, text: full, left: right - (widths[label] ?? 0), right, y }
    }),
    more: undefined,
  } satisfies AvgLabelLayout
})
