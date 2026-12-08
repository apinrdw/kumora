// What the Broker inventory chart draws over Lightweight Charts' series
// (spec apinrdw/kumora#938, "Panes and scales"): the amber gap-day bands and
// the teal selection band, the lines' dotted crossing of a gap, the marked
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

import type { DaySpan } from "@/lib/broker-inventory"
import { daysInView } from "@/lib/days-in-view"
import { pushApart, stackApart } from "@/lib/line-tags"

// A tag on the net axis is this many px tall: 11 px type and its padding.
const TAG_HEIGHT = 17
// A band's "gap" label runs across it from this many px wide; a narrower
// band has none.
const BAND_LABEL = 28
// An Avg line's label has this many px each side of its text, and a column
// of labels this many px between it and the next.
const LABEL_PADDING = 4
const COLUMN_GAP = 2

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

// The gap days' amber dashed bands, labelled "gap" in the plot's pane, and
// the selection's or drag's teal band over them, under the series.
class DayBands extends Drawn {
  private gaps: ReadonlyArray<DaySpan> = []
  private selection: DaySpan | undefined

  constructor(
    private readonly colors: BandColors,
    private readonly labelled: boolean
  ) {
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
        if (
          at === undefined ||
          !this.labelled ||
          at.to - at.from < BAND_LABEL * h
        )
          continue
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

  constructor(
    private readonly colors: MarkerColors,
    private readonly tagged: boolean
  ) {
    super("top")
  }

  set(day: number | undefined, pinned: boolean, label: string) {
    this.day = day
    this.pinned = pinned
    this.label = label
    this.redraw()
  }

  timeAxisViews() {
    return this.tagged ? this.tags : []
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

interface TaggedLine {
  readonly key: string
  readonly tag: (net: number) => string
  readonly values: ReadonlyArray<number>
  readonly color: string
}

// Each line's tag on the net axis, at its last visible value, in its colour;
// tags that would overlap are pushed apart. Attached to a series on the net
// scale, whose coordinates every line shares.
class LineTags implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | undefined
  private views: ReadonlyArray<ISeriesPrimitiveAxisView> = []
  // Each drawn tag's line and its centre's y, for `tagAt`.
  private placed: ReadonlyArray<{ key: string; y: number }> = []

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
      const y = series.priceToCoordinate(net)
      return y === null ? [] : [{ line, net, y }]
    })
    const ys = Effect.runSync(
      pushApart(
        shown.map(({ y }) => y),
        { gap: TAG_HEIGHT, top: 0, bottom: series.getPane().getHeight() }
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
    return this.placed.find((tag) => Math.abs(tag.y - y) <= TAG_HEIGHT / 2)?.key
  }
}

// One Avg line's label: its whole text, `AK [F] avg buy 1,245`, at its
// price, on its colour.
interface AvgLabel {
  readonly price: number
  readonly text: string
  readonly color: string
}

// Each Avg line's whole label against the price axis, at its price, in
// `ink` on the line's colour. The library's price line draws only the
// dashed line: Lightweight Charts 5.2.1 shows a price line's title only
// beside its axis label, which reads the price snapped to IDX ticks.
// Labels are opaque, so none may sit over another: `stackApart` pushes
// labels that would overlap apart, and deals more than the pane holds in
// one column to columns further left. A label whose line is off the pane
// is not drawn, as its line isn't.
class AvgLabels extends Drawn {
  constructor(
    private readonly labels: ReadonlyArray<AvgLabel>,
    private readonly ink: string
  ) {
    super("top")
  }

  protected draw: IPrimitivePaneRenderer["draw"] = (target) =>
    target.useBitmapCoordinateSpace((scope) => {
      const series = this.attachedTo?.series
      if (series === undefined) return
      const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope
      const height = scope.mediaSize.height
      context.save()
      context.font = `${Math.round(11 * v)}px sans-serif`
      context.textAlign = "right"
      context.textBaseline = "middle"
      const shown = this.labels.flatMap((label) => {
        const y = series.priceToCoordinate(label.price)
        return y === null || y < 0 || y > height
          ? []
          : [
              {
                ...label,
                y,
                width:
                  context.measureText(label.text).width + 2 * LABEL_PADDING * h,
              },
            ]
      })
      const placed = Effect.runSync(
        stackApart(
          shown.map(({ y }) => y),
          { gap: TAG_HEIGHT, top: 0, bottom: height }
        )
      )
      // Each column's right edge: the first's at the pane's, each next one
      // left of the widest label before it.
      const widest: Array<number> = []
      shown.forEach(({ width }, at) => {
        const column = placed[at]?.column ?? 0
        widest[column] = Math.max(widest[column] ?? 0, width)
      })
      const rights = [scope.bitmapSize.width]
      for (const width of widest)
        rights.push((rights.at(-1) ?? 0) - width - COLUMN_GAP * h)
      for (const [at, { text, color, width }] of shown.entries()) {
        const { column, y } = placed[at] ?? { column: 0, y: 0 }
        const right = rights[column] ?? 0
        context.fillStyle = color
        context.fillRect(
          right - width,
          Math.round((y - TAG_HEIGHT / 2) * v),
          width,
          Math.round(TAG_HEIGHT * v)
        )
        context.fillStyle = this.ink
        context.fillText(text, right - LABEL_PADDING * h, y * v)
      }
      context.restore()
    })
}

type Primitive = ISeriesPrimitive<Time>

// The bands for one pane; the plot's pane labels each gap.
export const makeDayBands = (colors: BandColors, labelled: boolean) =>
  Effect.sync(
    (): Primitive & {
      readonly set: (
        gaps: ReadonlyArray<DaySpan>,
        selection: DaySpan | undefined
      ) => void
    } => new DayBands(colors, labelled)
  )

export const makeGapCrossings = (
  built: ReadonlyArray<boolean>,
  values: ReadonlyArray<number>,
  color: string
) => Effect.sync((): Primitive => new GapCrossings(built, values, color))

// The marked day's crosshair for one pane; the plot's pane tags its date.
export const makeDayMarker = (colors: MarkerColors, tagged: boolean) =>
  Effect.sync(
    (): Primitive & {
      readonly set: (
        day: number | undefined,
        pinned: boolean,
        label: string
      ) => void
    } => new DayMarker(colors, tagged)
  )

// The line tags for `lines`, written in `ink` on each line's colour.
export const makeLineTags = (lines: ReadonlyArray<TaggedLine>, ink: string) =>
  Effect.sync(
    (): Primitive & { readonly tagAt: (y: number) => string | undefined } =>
      new LineTags(lines, ink)
  )

// The Avg lines' labels of `labels`, written in `ink` on each's colour.
export const makeAvgLabels = (labels: ReadonlyArray<AvgLabel>, ink: string) =>
  Effect.sync((): Primitive => new AvgLabels(labels, ink))
