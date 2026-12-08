// Where the Broker inventory chart's Avg line labels go (spec
// apinrdw/kumora#938, "Avg lines"): each against the price axis at its
// line's price, none over another.
import { Effect } from "effect"

import { AXIS_FONT_SIZE, stackApart } from "@/lib/line-tags"

// A label's type, px: the axis type, as the price axis it lies against and
// the lines' tags are set in, though we draw it, not the library.
export const LABEL_FONT_SIZE = AXIS_FONT_SIZE
// A label is its type and this many px above and below it tall, with this
// many px each side of its text, and a column of labels this many px
// between it and the next.
const LABEL_LEADING = 3
export const LABEL_HEIGHT = LABEL_FONT_SIZE + 2 * LABEL_LEADING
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

// A label to stack: its line's y, its text and its box's width.
interface Row {
  readonly y: number
  readonly text: string
  readonly width: number
}

// `rows` stacked apart in columns from the pane's right edge, each column
// as wide as its widest box, each box against its column's right edge; or
// nothing when the columns run off the pane's left edge.
const inColumns = Effect.fnUntraced(function* (
  pane: { readonly width: number; readonly height: number },
  rows: ReadonlyArray<Row>
) {
  const placed = yield* stackApart(
    rows.map(({ y }) => y),
    { gap: LABEL_HEIGHT, top: 0, bottom: pane.height }
  )
  const widest: Array<number> = []
  rows.forEach(({ width }, at) => {
    const column = placed[at]?.column ?? 0
    widest[column] = Math.max(widest[column] ?? 0, width)
  })
  const rights = [pane.width]
  for (const width of widest)
    rights.push((rights.at(-1) ?? 0) - width - COLUMN_GAP)
  if ((rights.at(-1) ?? 0) + COLUMN_GAP < 0) return undefined
  return rows.map(({ text, width }, at): LabelBox => {
    const { column, y } = placed[at] ?? { column: 0, y: 0 }
    const right = rights[column] ?? 0
    return { text, left: right - width, right, y }
  })
})

/**
 * Where each label goes in a `width` × `height` pane, by `measure`'s text
 * widths, every box whole inside the pane and none over another: stacked
 * apart in columns from the pane's right edge, as many as the pane's height
 * needs. When the whole labels' columns don't fit its width, every label is
 * compact; when even those don't, the first labels given that fit are drawn,
 * compact, and the one `+N more` counts the rest. A pane shorter than a
 * label draws none.
 */
export const layoutAvgLabels = Effect.fnUntraced(function* (
  pane: { readonly width: number; readonly height: number },
  labels: ReadonlyArray<AvgLabelText>,
  measure: (text: string) => number
) {
  const none: AvgLabelLayout = { shown: [], more: undefined }
  const holds = Math.floor(pane.height / LABEL_HEIGHT)
  if (holds === 0 || labels.length === 0) return none
  const row = (y: number, text: string): Row => ({
    y,
    text,
    width: measure(text) + 2 * LABEL_PADDING,
  })
  for (const form of ["full", "compact"] as const) {
    const boxes = yield* inColumns(
      pane,
      labels.map((label) => row(label.y, label[form]))
    )
    if (boxes !== undefined)
      return {
        shown: boxes.map((box, label) => ({ ...box, label })),
        more: undefined,
      } satisfies AvgLabelLayout
  }
  // As many columns as fit, each as wide as the widest compact label or the
  // longest marker, filled but for one row for the marker.
  const widest = Math.max(
    ...labels.map(({ compact }) => row(0, compact).width),
    row(0, `+${labels.length} more`).width
  )
  const columns = Math.floor((pane.width + COLUMN_GAP) / (widest + COLUMN_GAP))
  const kept = labels.slice(0, Math.max(0, columns * holds - 1))
  const boxes = yield* inColumns(pane, [
    ...kept.map(({ y, compact }) => row(y, compact)),
    row(pane.height, `+${labels.length - kept.length} more`),
  ])
  if (boxes === undefined) return none
  return {
    shown: boxes.slice(0, -1).map((box, label) => ({ ...box, label })),
    more: boxes.at(-1),
  } satisfies AvgLabelLayout
})
