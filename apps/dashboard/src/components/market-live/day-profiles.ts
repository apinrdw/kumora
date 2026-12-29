// The day profiles beside the candles (spec apinrdw/kumora#1210): the strip of
// columns over the candle chart's right edge, and the selected code's trading
// day so far, or up to a recorded day's cursor, that they draw. Loaded only
// with chart-canvas.tsx, in the browser.
import { MINUTE_MS } from "@workspace/relay"
import { Effect } from "effect"
import {
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
} from "lightweight-charts"

import {
  COLUMN_NAME,
  columnPx,
  dayFigures,
  dayProfiles,
  inValueArea,
  pointedFigures,
  profileGroups,
  shownColumns,
  ticksPerRow,
  type DayFigures,
  type PointedFigures,
  type ProfileColumn,
  type ProfileRow,
} from "@/lib/day-profiles"
import { DAY_PROFILES_LOOK } from "@/lib/day-profiles-look"
import {
  placeLabel,
  pointedLabels,
  type LabelPlace,
} from "@/lib/pointed-labels"

import type { CandleStore } from "./candle-store"
import {
  makeChartStrip,
  type ColumnFrame,
  type StripColumn,
} from "./chart-strip"
import type { DayProfilesRead } from "./day-profiles-header"
import type { ListenerStore } from "./listener-store"
import { attachPointedPrice } from "./pointed-price"
import type { ReplayCursor } from "./replay-cursor"
import { onSettings, profileSettings, shownPoc } from "./use-chart-settings"

type Groups = Effect.Success<ReturnType<typeof profileGroups>>
type Row = Groups["groups"][number] & { readonly opacity: number }
interface Drawn extends Omit<Groups, "groups"> {
  readonly groups: ReadonlyArray<Row>
}

// The rows every column draws at the frame's zoom, worked out once for all of
// them and kept while the figures hold and a zoom merges as many ticks: a pan
// changes the price fit on almost every frame. What they are goes on
// `marks` for the page e2e, each row of a column as `price:figure`.
const drawnRows = (
  held: () => {
    readonly rows: ReadonlyArray<ProfileRow>
    readonly figures: DayFigures | undefined
  },
  marks: HTMLElement
) =>
  Effect.sync(() => {
    let from: ReadonlyArray<ProfileRow> | undefined
    let zoom = ""
    let drawn: Drawn = { groups: [], most: 0, mostDelta: 0, mostPeriods: 0 }
    const mark = (figure: (row: Row) => number) =>
      drawn.groups.map((row) => `${row.price}:${figure(row)}`).join(" ")
    return (pxPerPrice: number) => {
      const { rows, figures } = held()
      const ticks = Effect.runSync(ticksPerRow(pxPerPrice))
      if (from !== rows || zoom !== ticks.join()) {
        from = rows
        zoom = ticks.join()
        const grouped = Effect.runSync(profileGroups(rows, ticks))
        drawn = {
          ...grouped,
          groups: grouped.groups.map((group) => ({
            ...group,
            opacity: Effect.runSync(inValueArea(group, figures))
              ? 1
              : DAY_PROFILES_LOOK.dimmed,
          })),
        }
        marks.dataset.volumeProfile = mark(({ lots }) => lots)
        marks.dataset.deltaProfile = mark(({ delta }) => delta)
        marks.dataset.tpoProfile = mark(({ periods }) => periods.size)
      }
      return drawn
    }
  })

// Where a column's bars go, from its left edge, and how long a full one is.
const barsOf = ({ left, width, horizontal }: ColumnFrame) => {
  const { barLeftPx, barRightPx } = DAY_PROFILES_LOOK
  return Effect.succeed({
    start: left + Math.round(barLeftPx * horizontal),
    full: width - Math.round((barLeftPx + barRightPx) * horizontal),
  })
}

// Where a row's bar goes, a pixel short of the next where the row itself is tall
// enough to spare it: a price band's shorter first row can go without the pixel
// its other rows have.
// A plain function, not an Effect: every paint of the chart places every row of
// every column with it. Measured 2026-12-27 on the dev machine, three columns of
// 101 rows: 2 µs a paint plain, 65 µs as Effects. What calls it stays in one.
const barOf = (
  { y, vertical, pxPerPrice }: ColumnFrame,
  { top, bottom }: Row
) => {
  const above = Math.round(y(top))
  // By the height before rounding, which is the same for every row of a price
  // band but its first and last.
  const gap = (top - bottom) * pxPerPrice > 4 ? Math.round(vertical) : 0
  return {
    above,
    height: Math.max(1, Math.round(y(bottom)) - above - gap),
  }
}

const volumeLength = ({ lots }: Row, most: number, full: number) =>
  Math.max(1, Math.round((lots / most) * full))

// The Volume column: a gray bar per row, its length the row's share of the
// day's largest, and the POC's row, if `poc` gives one, outlined.
const volumeColumn = (
  drawnAt: (pxPerPrice: number) => Drawn,
  poc: () => number | undefined,
  colors: { readonly volume: string; readonly poc: string },
  marks: HTMLElement
) =>
  Effect.sync((): StripColumn => ({
    title: COLUMN_NAME.volume,
    short: "Vol",
    draw: (frame) => {
      const { context, pxPerPrice, horizontal } = frame
      const { groups, most } = drawnAt(pxPerPrice)
      const { start, full } = Effect.runSync(barsOf(frame))
      const lengthOf = (row: Row) => volumeLength(row, most, full)
      context.fillStyle = colors.volume
      for (const row of groups) {
        const { above, height } = barOf(frame, row)
        context.globalAlpha = row.opacity
        context.fillRect(start, above, lengthOf(row), height)
      }
      context.globalAlpha = 1
      const at = poc()
      const held =
        at === undefined
          ? undefined
          : groups.find(({ price, highest }) => price <= at && at <= highest)
      marks.dataset.profilePoc = String(held?.price ?? "")
      if (held === undefined) return
      // Round the bar, not on it, so a thin row's bar still shows.
      const { above, height } = barOf(frame, held)
      const line = Math.max(1, Math.round(horizontal))
      context.strokeStyle = colors.poc
      context.lineWidth = line
      context.strokeRect(
        start - line / 2,
        above - line / 2,
        lengthOf(held) + line,
        height + line
      )
    },
  }))

// The Delta column's middle line, `line` wide from `middle` on, and how long a
// full bar either side of it is.
const middleOf = (frame: ColumnFrame) =>
  Effect.map(barsOf(frame), ({ start, full }) => {
    const line = Math.max(1, Math.floor(frame.horizontal))
    const half = Math.floor((full - line) / 2)
    return { line, half, middle: start + half }
  })

// The Delta column: a bar per row right of a middle line where buyers were the
// aggressor, left of it where sellers were, half the column for the day's
// largest either way. A row whose sides are even has none.
const deltaColumn = (
  drawnAt: (pxPerPrice: number) => Drawn,
  colors: { readonly up: string; readonly down: string; readonly line: string }
) =>
  Effect.sync((): StripColumn => ({
    title: COLUMN_NAME.delta,
    draw: (frame) => {
      const { context, pxPerPrice } = frame
      const { groups, mostDelta } = drawnAt(pxPerPrice)
      const { line, half, middle } = Effect.runSync(middleOf(frame))
      context.fillStyle = colors.line
      context.fillRect(middle, 0, line, context.canvas.height)
      for (const row of groups) {
        if (row.delta === 0) continue
        const { above, height } = barOf(frame, row)
        const length = Math.max(
          1,
          Math.round((Math.abs(row.delta) / mostDelta) * half)
        )
        context.globalAlpha = row.opacity
        context.fillStyle = row.delta > 0 ? colors.up : colors.down
        context.fillRect(
          row.delta > 0 ? middle + line : middle - length,
          above,
          length,
          height
        )
      }
      context.globalAlpha = 1
    },
  }))

// The least a TPO block's width, in CSS px, that spares a gap to the next.
const BLOCK_APART_PX = 3

const tpoLength = ({ periods }: Row, block: number) =>
  Math.max(periods.size === 0 ? 0 : 1, Math.round(periods.size * block))

// The TPO column: a block per period, the row with the most filling the
// column. A row is one bar, and the gaps between blocks, at the same places in
// every row, are cut down the whole column.
const tpoColumn = (
  drawnAt: (pxPerPrice: number) => Drawn,
  colors: { readonly block: string; readonly ground: string }
) =>
  Effect.sync((): StripColumn => ({
    title: COLUMN_NAME.tpo,
    draw: (frame) => {
      const { context, pxPerPrice, horizontal } = frame
      const { groups, mostPeriods } = drawnAt(pxPerPrice)
      const { start, full } = Effect.runSync(barsOf(frame))
      const block = full / mostPeriods
      context.fillStyle = colors.block
      for (const row of groups) {
        if (row.periods.size === 0) continue
        const { above, height } = barOf(frame, row)
        const length = tpoLength(row, block)
        context.globalAlpha = row.opacity
        context.fillRect(start, above, length, height)
      }
      context.globalAlpha = 1
      if (block < BLOCK_APART_PX * horizontal) return
      const gap = Math.max(1, Math.floor(horizontal))
      context.fillStyle = colors.ground
      for (let count = 1; count <= mostPeriods; count++)
        context.fillRect(
          start + Math.round(count * block) - gap,
          0,
          gap,
          context.canvas.height
        )
    },
  }))

// How tall a pointed price's figure is with its ground, and the ground's room
// either side of the text, in CSS px.
const LABEL_PX = 16
const LABEL_SIDE_PX = 2

// The pointed price's own figure in `column`, level with the drawn row that
// holds it: past the bar's end, or for Delta on the side of the middle line
// its bar leaves free, where there is room. Returns the text drawn.
const drawLabel = (
  column: ProfileColumn,
  frame: ColumnFrame,
  { groups, most, mostPeriods }: Drawn,
  { price, traded }: PointedFigures,
  colors: {
    readonly up: string
    readonly down: string
    readonly ground: string
    readonly pointed: string
  }
) =>
  Effect.gen(function* () {
    const row = groups.find(
      (each) => each.price <= price && price <= each.highest
    )
    if (row === undefined || traded === undefined) return undefined
    const { context, left, width, horizontal, vertical, y } = frame
    const label = (yield* pointedLabels(traded))[column]
    const { start, full } = yield* barsOf(frame)
    const { line, middle } = yield* middleOf(frame)
    const beside: Record<ProfileColumn, Omit<LabelPlace, "width">> = {
      volume: { at: start + volumeLength(row, most, full), side: "right" },
      delta:
        row.delta > 0
          ? { at: middle, side: "left" }
          : { at: middle + line, side: "right" },
      tpo: {
        at: start + tpoLength(row, full / Math.max(1, mostPeriods)),
        side: "right",
      },
    }
    const { at, side } = beside[column]
    const wide = (text: string) =>
      context.measureText(text).width / horizontal + LABEL_SIDE_PX * 2
    const placed = yield* placeLabel(
      { width: width / horizontal, at: (at - left) / horizontal, side },
      { full: wide(label.full), tight: wide(label.tight) }
    )
    const text = label[placed.text]
    const tall = LABEL_PX * vertical
    // Whole at the pane's edges, where a row is cut off.
    const above = Math.max(
      DAY_PROFILES_LOOK.titlePx * vertical,
      Math.min(
        context.canvas.height - tall,
        Math.round((y(row.top) + y(row.bottom) - tall) / 2)
      )
    )
    const from = left + Math.round(placed.left * horizontal)
    context.fillStyle = colors.ground
    context.fillRect(from, above, Math.ceil(wide(text) * horizontal), tall)
    context.fillStyle =
      label.tone === "flat" ? colors.pointed : colors[label.tone]
    context.fillText(text, from + LABEL_SIDE_PX * horizontal, above + tall / 2)
    return text
  })

// The day profiles' strip on `chart`, and `follow`, which keeps its figures at
// `store`'s and `cursor`'s until the returned stop, worked out at most once
// an animation frame. It also puts the pointed price's band over `series` and
// the strip, so call it after the strip is attached.
export const makeDayProfiles = Effect.fnUntraced(function* ({
  chart,
  series,
  element,
  store,
  cursor,
  shown,
  read,
  colors,
}: {
  readonly chart: IChartApi
  // The series with the prices.
  readonly series: ISeriesApi<SeriesType, Time>
  readonly element: HTMLElement
  readonly store: CandleStore
  readonly cursor: ReplayCursor | undefined
  // Whether the code has day profiles at all: an index, with no footprint, has
  // none at any width.
  readonly shown: boolean
  // Where the page's header reads the figures from.
  readonly read: ListenerStore<DayProfilesRead>
  readonly colors: {
    readonly poc: string
    readonly volume: string
    readonly up: string
    readonly down: string
    readonly middle: string
    readonly tpo: string
    readonly band: string
    readonly pointed: string
    readonly ground: string
    readonly edge: string
    readonly text: string
  }
}) {
  let rows: ReadonlyArray<ProfileRow> = []
  let figures: DayFigures | undefined
  const drawnAt = yield* drawnRows(() => ({ rows, figures }), element)
  const columns: Record<ProfileColumn, StripColumn> = {
    volume: yield* volumeColumn(
      drawnAt,
      () => (Effect.runSync(shownPoc) ? figures?.poc : undefined),
      colors,
      element
    ),
    delta: yield* deltaColumn(drawnAt, {
      up: colors.up,
      down: colors.down,
      line: colors.middle,
    }),
    tpo: yield* tpoColumn(drawnAt, {
      block: colors.tpo,
      ground: colors.ground,
    }),
  }
  let showing: ReadonlyArray<ProfileColumn> = []
  let price: number | undefined
  let pointed: PointedFigures | undefined
  const tell = () => {
    pointed =
      price === undefined
        ? undefined
        : Effect.runSync(pointedFigures(rows, price))
    read.set(shown ? { columns: showing, figures, pointed } : undefined)
  }
  const strip = yield* makeChartStrip({
    chart,
    element,
    layout: (plot) => {
      const next = shown
        ? Effect.runSync(
            Effect.flatMap(profileSettings, ({ columns: chosen }) =>
              shownColumns(chosen, plot)
            )
          )
        : []
      if (next.join() !== showing.join()) {
        showing = next
        // The library's own crosshair sits on the bar's close: beside the band
        // it would name another price than the header line.
        chart.applyOptions({
          crosshair: {
            mode:
              showing.length > 0 ? CrosshairMode.Normal : CrosshairMode.Magnet,
          },
        })
        tell()
      }
      return {
        columns: showing.map((column) => columns[column]),
        columnPx: Effect.runSync(columnPx(plot)),
      }
    },
    colors,
  })
  const minuteNow = () =>
    cursor === undefined
      ? Number.POSITIVE_INFINITY
      : Math.floor(cursor.state().at / MINUTE_MS) * MINUTE_MS

  const follow = () => {
    let minute = minuteNow()
    let { block } = Effect.runSync(profileSettings)
    let frame = 0
    const work = () => {
      frame = 0
      rows = Effect.runSync(dayProfiles(store.footprints(), minute, block))
      figures = Effect.runSync(dayFigures(rows))
      tell()
      strip.redraw()
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(work)
    }
    work()
    const stopBand = Effect.runSync(
      attachPointedPrice({
        chart,
        series,
        shown: () => showing.length > 0,
        pointed: (next) => {
          price = next
          element.dataset.pointedFigures = ""
          tell()
        },
        over: (target) => {
          const texts: Array<string> = []
          strip.drawOver(target, (index, place) => {
            const column = showing[index]
            if (column === undefined || pointed === undefined) return
            const text = Effect.runSync(
              drawLabel(
                column,
                place,
                drawnAt(place.pxPerPrice),
                pointed,
                colors
              )
            )
            if (text !== undefined) texts.push(text)
          })
          element.dataset.pointedFigures = texts.join(" ")
        },
        color: colors.band,
        marks: element,
      })
    )
    const stopStore = store.subscribe(schedule)
    const stopSettings = onSettings(() => {
      strip.relayout()
      const next = Effect.runSync(profileSettings).block
      if (next === block) return
      block = next
      schedule()
    })
    const stopCursor = cursor?.subscribe(() => {
      const next = minuteNow()
      if (next === minute) return
      minute = next
      schedule()
    })
    return () => {
      stopBand()
      stopStore()
      stopSettings()
      stopCursor?.()
      cancelAnimationFrame(frame)
      read.set(undefined)
    }
  }
  return { strip, follow }
})
