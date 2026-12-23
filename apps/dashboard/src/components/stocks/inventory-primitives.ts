// What the Broker inventory chart draws over Lightweight Charts' series
// (spec apinrdw/kumora#938, "Panes and scales"): the amber gap-day bands and
// the teal selection band, each ex-date's tagged rule, the lines' dotted crossing of a gap, the marked
// day's crosshair with its date tag, the lines' tags on the net axis, and
// the Avg lines' labels against the price axis.
// Loaded only in the browser, by the canvas.
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  ITimeScaleApi,
  Logical,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts"

import { Effect } from "effect"

import type { DaySpan, ExDateMark } from "@/lib/broker-inventory"
import { daysInView } from "@/lib/days-in-view"
import {
  LABEL_FONT_SIZE,
  LABEL_HEIGHT,
  LABEL_PADDING,
  type LabelBox,
  layoutAvgLabels,
} from "@/lib/avg-labels"
import { lineTagHeight, pushApart } from "@/lib/line-tags"

// A band's "gap" label runs across it from this many px wide; a narrower
// band has none.
const BAND_LABEL = 28

// A base for primitives that draw in a pane: they keep what they were
// attached to and ask for a redraw when they change.
abstract class Drawn implements ISeriesPrimitive<Time> {
  protected attachedTo: SeriesAttachedParameter<Time> | undefined
  protected abstract draw: IPrimitivePaneRenderer["draw"]
  private readonly views: ReadonlyArray<IPrimitivePaneView> = [
    {
      zOrder: () => this.zOrder,
      renderer: () => ({ draw: (target) => this.draw(target) }),
    },
  ]

  constructor(private readonly zOrder: "bottom" | "top") {}

  attached(parameter: SeriesAttachedParameter<Time>) {
    this.attachedTo = parameter
  }

  detached() {
    this.attachedTo = undefined
  }

  paneViews() {
    return this.views
  }

  protected redraw() {
    this.attachedTo?.requestUpdate()
  }

  // A span of days' left and right edges, in media px: a day's column is
  // its bar spacing wide, centred on it.
  protected edges(span: DaySpan) {
    const timeScale = this.attachedTo?.chart.timeScale()
    if (timeScale === undefined) return undefined
    return Effect.runSync(columnEdges(timeScale, span))
  }
}

const columnEdges = (timeScale: ITimeScaleApi<Time>, [first, last]: DaySpan) =>
  Effect.sync(() => {
    // Whole days only: Lightweight Charts 5.2.1's logicalToCoordinate
    // answers 0 for a fractional position.
    const left = timeScale.logicalToCoordinate(first as Logical)
    const right = timeScale.logicalToCoordinate(last as Logical)
    if (left === null || right === null) return undefined
    const half = timeScale.options().barSpacing / 2
    return { left: left - half, right: right + half }
  })

interface BandColors {
  readonly gap: string
  readonly gapEdge: string
  readonly gapText: string
  readonly selection: string
  readonly selectionEdge: string
}

// The gap days' amber dashed bands, each labelled "gap", and
// the selection's or drag's teal band over them, under the series.
class DayBands extends Drawn {
  private gaps: ReadonlyArray<DaySpan> = []
  private selection: DaySpan | undefined

  constructor(private readonly colors: BandColors) {
    super("bottom")
  }

  set(gaps: ReadonlyArray<DaySpan>, selection: DaySpan | undefined) {
    this.gaps = gaps
    this.selection = selection
    this.redraw()
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      const height = scope.bitmapSize.height
      const band = (span: DaySpan, fill: string, edge: string) => {
        const at = this.edges(span)
        if (at === undefined) return undefined
        const [from, to] = [Math.round(at.left * h), Math.round(at.right * h)]
        context.fillStyle = fill
        context.fillRect(from, 0, to - from, height)
        context.strokeStyle = edge
        context.lineWidth = Math.max(1, Math.floor(h))
        context.strokeRect(from + 0.5, 0.5, to - from - 1, height - 1)
        return { from, to }
      }
      context.save()
      context.setLineDash([2 * h, 3 * h])
      for (const gap of this.gaps) {
        const at = band(gap, this.colors.gap, this.colors.gapEdge)
        if (at === undefined || at.to - at.from < BAND_LABEL * h) continue
        context.fillStyle = this.colors.gapText
        context.font = `${Math.round(10 * v)}px sans-serif`
        context.textAlign = "center"
        context.fillText("gap", (at.from + at.to) / 2, 12 * v)
      }
      context.setLineDash([])
      if (this.selection !== undefined)
        band(this.selection, this.colors.selection, this.colors.selectionEdge)
      context.restore()
    })
}

// A line's segments into and out of a gap day, dotted: the line series
// leaves them transparent.
class GapCrossings extends Drawn {
  constructor(
    private readonly built: ReadonlyArray<boolean>,
    private readonly values: ReadonlyArray<number>,
    private readonly color: string
  ) {
    super("bottom")
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const series = this.attachedTo?.series
      const timeScale = this.attachedTo?.chart.timeScale()
      if (series === undefined || timeScale === undefined) return
      const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      const point = (day: number) => {
        const x = timeScale.logicalToCoordinate(day as Logical)
        const y = series.priceToCoordinate(this.values[day] ?? 0)
        return x === null || y === null ? undefined : { x: x * h, y: y * v }
      }
      context.save()
      context.strokeStyle = this.color
      context.globalAlpha = 0.7
      context.lineWidth = 1.2 * h
      context.setLineDash([2 * h, 3 * h])
      context.beginPath()
      for (let day = 1; day < this.values.length; day++) {
        if (this.built[day] && this.built[day - 1]) continue
        const [from, to] = [point(day - 1), point(day)]
        if (from === undefined || to === undefined) continue
        context.moveTo(from.x, from.y)
        context.lineTo(to.x, to.y)
      }
      context.stroke()
      context.restore()
    })
}

interface MarkerColors {
  readonly pinned: string
  readonly hover: string
  readonly tag: string
  readonly tagText: string
}

// The hovered or pinned day's crosshair: dashed when hovered, solid teal
// when pinned. In the plot's pane it also tags the day's date on the time
// axis.
class DayMarker extends Drawn {
  private day: number | undefined
  private pinned = false
  private label = ""
  private readonly tags: ReadonlyArray<ISeriesPrimitiveAxisView> = [
    {
      coordinate: () =>
        this.day === undefined
          ? -1
          : (this.attachedTo?.chart
              .timeScale()
              .logicalToCoordinate(this.day as Logical) ?? -1),
      text: () => this.label,
      textColor: () => this.colors.tagText,
      backColor: () => this.colors.tag,
      visible: () => this.day !== undefined,
    },
  ]

  constructor(private readonly colors: MarkerColors) {
    super("top")
  }

  set(day: number | undefined, pinned: boolean, label: string) {
    this.day = day
    this.pinned = pinned
    this.label = label
    this.redraw()
  }

  timeAxisViews() {
    return this.tags
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      if (this.day === undefined) return
      const x = this.attachedTo?.chart
        .timeScale()
        .logicalToCoordinate(this.day as Logical)
      if (x === null || x === undefined) return
      const { context, horizontalPixelRatio: h } = scope
      const width = Math.max(1, Math.floor(h))
      const left = Math.round(x * h) - Math.floor(width / 2)
      context.save()
      context.fillStyle = this.pinned ? this.colors.pinned : this.colors.hover
      if (this.pinned) context.fillRect(left, 0, width, scope.bitmapSize.height)
      else
        for (let y = 0; y < scope.bitmapSize.height; y += 6 * h)
          context.fillRect(left, y, width, 3 * h)
      context.restore()
    })
}

interface ExDateColors {
  readonly rule: string
  readonly tag: string
  readonly tagText: string
}

// Each ex-date's dashed rule at the left edge of its day's column, where
// the new basis starts, tagged at the top with its corporate action,
// `SS 1:5`, under the series. A tag that would cover another drops a row.
class ExDateRules extends Drawn {
  private marks: ReadonlyArray<ExDateMark> = []

  constructor(private readonly colors: ExDateColors) {
    super("bottom")
  }

  set(marks: ReadonlyArray<ExDateMark>) {
    this.marks = marks
    this.redraw()
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      const height = scope.bitmapSize.height
      context.save()
      context.font = `${Math.round(10 * v)}px sans-serif`
      context.textBaseline = "middle"
      // Each row's placed tags, as [left, right] in bitmap px.
      const rows: Array<Array<readonly [number, number]>> = []
      for (const { day, tag } of this.marks) {
        const at = this.edges([day, day])
        if (at === undefined) continue
        const x = Math.round(at.left * h)
        context.fillStyle = this.colors.rule
        for (let y = 0; y < height; y += 6 * v)
          context.fillRect(x, y, Math.max(1, Math.floor(h)), 3 * v)
        const width = context.measureText(tag).width + 8 * h
        // Right of the rule, or left of it where the pane would cut it off.
        const left =
          x + 2 * h + width <= scope.bitmapSize.width
            ? x + 2 * h
            : x - 2 * h - width
        const free = (row: ReadonlyArray<readonly [number, number]>) =>
          row.every(([from, to]) => left + width < from || left > to)
        let row = rows.findIndex(free)
        if (row === -1) row = rows.push([]) - 1
        rows[row]?.push([left, left + width])
        const top = (18 + row * 16) * v
        context.fillStyle = this.colors.tag
        context.fillRect(left, top, width, 14 * v)
        context.fillStyle = this.colors.tagText
        context.fillText(tag, left + 4 * h, top + 7 * v)
      }
      context.restore()
    })
}

interface TaggedLine {
  readonly key: string
  readonly tag: (net: number) => string
  // Its raw nets, which the tag prints, and the values it is drawn at on
  // the net scale: the same under Shared, stretched under Own range.
  readonly values: ReadonlyArray<number>
  readonly plotted: ReadonlyArray<number>
  readonly color: string
}

// Each line's tag on the net axis, at its last visible value, in its colour;
// tags that would overlap are pushed apart. Attached to a series on the net
// scale, whose coordinates every line shares.
// Decision: Own range keeps the lines on the right scale, its labels blank
// (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
class LineTags implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | undefined
  private views: ReadonlyArray<ISeriesPrimitiveAxisView> = []
  // Each drawn tag's line and its centre's y, and their height, for `tagAt`.
  private placed: ReadonlyArray<{ key: string; y: number }> = []
  private height = 0

  constructor(
    private readonly lines: ReadonlyArray<TaggedLine>,
    private readonly ink: string
  ) {}

  attached(parameter: SeriesAttachedParameter<Time>) {
    this.attachedTo = parameter
  }

  detached() {
    this.attachedTo = undefined
  }

  updateAllViews() {
    const series = this.attachedTo?.series
    const range = this.attachedTo?.chart.timeScale().getVisibleLogicalRange()
    const days = this.lines[0]?.values.length ?? 0
    if (series === undefined || range == null || days === 0) {
      this.views = []
      this.placed = []
      return
    }
    const [, day] = Effect.runSync(daysInView(range, days))
    const shown = this.lines.flatMap((line) => {
      const net = line.values[day] ?? 0
      const y = series.priceToCoordinate(line.plotted[day] ?? 0)
      return y === null ? [] : [{ line, net, y }]
    })
    this.height = Effect.runSync(lineTagHeight(window.devicePixelRatio || 1))
    const ys = Effect.runSync(
      pushApart(
        shown.map(({ y }) => y),
        { gap: this.height, top: 0, bottom: series.getPane().getHeight() }
      )
    )
    this.placed = shown.map(({ line }, at) => ({
      key: line.key,
      y: ys[at] ?? 0,
    }))
    this.views = shown.map(({ line, net }, at) => {
      const text = line.tag(net)
      const y = ys[at] ?? 0
      return {
        coordinate: () => y,
        text: () => text,
        textColor: () => this.ink,
        backColor: () => line.color,
      }
    })
  }

  priceAxisViews() {
    return this.views
  }

  // The line whose tag is at `y` on the axis, if any.
  tagAt(y: number) {
    return this.placed.find((tag) => Math.abs(tag.y - y) <= this.height / 2)
      ?.key
  }
}

// One Avg line's label: its whole text, `AK [F] avg buy 1,245`, its compact
// one, `AK [F] B 1,245`, its price, and its colour.
interface AvgLabel {
  readonly price: number
  readonly text: string
  readonly compact: string
  readonly color: string
}

// Each Avg line's label against the price axis, at its price, in `ink` on
// the line's colour, where `layoutAvgLabels` puts it. The library's price
// line draws only the dashed line: Lightweight Charts 5.2.1 shows a price
// line's title only beside its axis label, which reads the price snapped to
// IDX ticks. A label whose line is off the pane is not drawn, as its line
// isn't.
class AvgLabels extends Drawn {
  constructor(
    private readonly labels: ReadonlyArray<AvgLabel>,
    private readonly colors: { readonly ink: string; readonly more: string }
  ) {
    super("top")
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const series = this.attachedTo?.series
      if (series === undefined) return
      const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      const { width, height } = scope.mediaSize
      context.save()
      context.font = `${Math.round(LABEL_FONT_SIZE * v)}px sans-serif`
      context.textAlign = "left"
      context.textBaseline = "middle"
      const shown = this.labels.flatMap((label) => {
        const y = series.priceToCoordinate(label.price)
        return y === null || y < 0 || y > height
          ? []
          : [
              {
                y,
                full: label.text,
                compact: label.compact,
                color: label.color,
              },
            ]
      })
      const layout = Effect.runSync(
        layoutAvgLabels(
          { width, height },
          shown,
          (text) => context.measureText(text).width / h
        )
      )
      // The layout stacks the labels from the pane's right edge; the price
      // axis is on its left, so each box is drawn mirrored, against it.
      const paint = (box: LabelBox, color: string) => {
        const left = width - box.right
        context.fillStyle = color
        context.fillRect(
          left * h,
          (box.y - LABEL_HEIGHT / 2) * v,
          (box.right - box.left) * h,
          LABEL_HEIGHT * v
        )
        context.fillStyle = this.colors.ink
        context.fillText(box.text, (left + LABEL_PADDING) * h, box.y * v)
      }
      for (const box of layout.shown)
        paint(box, shown[box.label]?.color ?? this.colors.more)
      if (layout.more !== undefined) paint(layout.more, this.colors.more)
      context.restore()
    })
}

type Primitive = ISeriesPrimitive<Time>

// The gap days' and the selection's bands.
export const makeDayBands = (colors: BandColors) =>
  Effect.sync(
    (): Primitive & {
      readonly set: (
        gaps: ReadonlyArray<DaySpan>,
        selection: DaySpan | undefined
      ) => void
    } => new DayBands(colors)
  )

// The ex-dates' tagged rules.
export const makeExDateRules = (colors: ExDateColors) =>
  Effect.sync(
    (): Primitive & {
      readonly set: (marks: ReadonlyArray<ExDateMark>) => void
    } => new ExDateRules(colors)
  )

export const makeGapCrossings = (
  built: ReadonlyArray<boolean>,
  values: ReadonlyArray<number>,
  color: string
) => Effect.sync((): Primitive => new GapCrossings(built, values, color))

// The marked day's crosshair, its date tagged on the time axis.
export const makeDayMarker = (colors: MarkerColors) =>
  Effect.sync(
    (): Primitive & {
      readonly set: (
        day: number | undefined,
        pinned: boolean,
        label: string
      ) => void
    } => new DayMarker(colors)
  )

// The line tags for `lines`, written in `ink` on each line's colour.
export const makeLineTags = (lines: ReadonlyArray<TaggedLine>, ink: string) =>
  Effect.sync(
    (): Primitive & { readonly tagAt: (y: number) => string | undefined } =>
      new LineTags(lines, ink)
  )

// The Avg lines' labels of `labels`, written in `ink` on each's colour, and
// the `+N more` marker for those the pane can't hold on `more`.
export const makeAvgLabels = (
  labels: ReadonlyArray<AvgLabel>,
  colors: { readonly ink: string; readonly more: string }
) => Effect.sync((): Primitive => new AvgLabels(labels, colors))
