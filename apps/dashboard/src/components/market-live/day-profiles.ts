// The day profiles beside the candles (spec apinrdw/kumora#1210): the strip of
// columns over the candle chart's right edge, and the selected code's trading
// day so far, or up to a recorded day's cursor, that they draw. Loaded only
// with chart-canvas.tsx, in the browser.
import { MINUTE_MS } from "@workspace/relay"
import { Effect } from "effect"
import type { IChartApi } from "lightweight-charts"

import {
  columnPx,
  dayFigures,
  dayProfiles,
  inValueArea,
  profileGroups,
  type DayFigures,
  type ProfileRow,
} from "@/lib/day-profiles"

import type { CandleStore } from "./candle-store"
import { makeChartStrip, type StripColumn } from "./chart-strip"
import type { DayProfilesRead } from "./day-profiles-header"
import type { ListenerStore } from "./listener-store"
import type { ReplayCursor } from "./replay-cursor"
import { onSettings, shownPoc } from "./use-chart-settings"

// The narrowest plot the columns show on: below it the candles need its whole
// width.
const PLOT_LEAST_PX = 480

// The opacity of a row outside the value area, in every column.
const DIMMED = 0.4

// A drawn row's span of prices.
type RowSpan = Parameters<typeof inValueArea>[0]

// The Volume column: a gray bar per row, its length the row's share of the
// day's largest, drawn at the `opacity` it is given, and the POC's row, if
// `poc` gives one, outlined. What it last drew goes on `marks` for the page
// e2e, each row as `price:lots`.
const volumeColumn = ({
  rows,
  opacity,
  poc,
  colors,
  marks,
}: {
  readonly rows: () => ReadonlyArray<ProfileRow>
  readonly opacity: (row: RowSpan) => number
  readonly poc: () => number | undefined
  readonly colors: { readonly volume: string; readonly poc: string }
  readonly marks: HTMLElement
}) =>
  Effect.sync((): StripColumn => {
    // The last draw's groups, kept while the rows and the zoom hold.
    let from: ReadonlyArray<ProfileRow> | undefined
    let zoom = 0
    let drawn: Effect.Success<ReturnType<typeof profileGroups>> = {
      groups: [],
      most: 0,
    }
    return {
      title: "Volume",
      draw: ({ context, left, width, horizontal, vertical, y, pxPerPrice }) => {
        if (from !== rows() || zoom !== pxPerPrice) {
          from = rows()
          zoom = pxPerPrice
          drawn = Effect.runSync(profileGroups(from, pxPerPrice))
          marks.dataset.volumeProfile = drawn.groups
            .map(({ price, lots }) => `${price}:${lots}`)
            .join(" ")
        }
        const start = left + Math.round(6 * horizontal)
        const full = width - Math.round(10 * horizontal)
        const boxOf = ({
          bottom,
          top,
          lots,
        }: (typeof drawn.groups)[number]) => {
          const above = Math.round(y(top))
          // A pixel between rows, once they are tall enough to spare it.
          const height = Math.max(1, Math.round(y(bottom)) - above)
          const gap = height > 4 * vertical ? Math.round(vertical) : 0
          return {
            above,
            wide: Math.max(1, Math.round((lots / drawn.most) * full)),
            tall: height - gap,
          }
        }
        context.fillStyle = colors.volume
        for (const group of drawn.groups) {
          const { above, wide, tall } = boxOf(group)
          context.globalAlpha = opacity(group)
          context.fillRect(start, above, wide, tall)
        }
        context.globalAlpha = 1
        const at = poc()
        const held =
          at === undefined
            ? undefined
            : drawn.groups.find(({ bottom, top }) => bottom < at && at < top)
        marks.dataset.profilePoc = String(held?.price ?? "")
        if (held === undefined) return
        // Round the bar, not on it, so a thin row's bar still shows.
        const { above, wide, tall } = boxOf(held)
        const line = Math.max(1, Math.round(horizontal))
        context.strokeStyle = colors.poc
        context.lineWidth = line
        context.strokeRect(
          start - line / 2,
          above - line / 2,
          wide + line,
          tall + line
        )
      },
    }
  })

// The day profiles' strip on `chart`, and `follow`, which keeps its figures at
// `store`'s and `cursor`'s until the returned stop, worked out at most once
// an animation frame.
export const makeDayProfiles = Effect.fnUntraced(function* ({
  chart,
  element,
  store,
  cursor,
  shown,
  read,
  colors,
}: {
  readonly chart: IChartApi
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
    readonly ground: string
    readonly edge: string
    readonly text: string
  }
}) {
  let rows: ReadonlyArray<ProfileRow> = []
  let figures: DayFigures | undefined
  const columns = [
    yield* volumeColumn({
      rows: () => rows,
      opacity: (row) =>
        Effect.runSync(inValueArea(row, figures)) ? 1 : DIMMED,
      poc: () => (shownPoc() ? figures?.poc : undefined),
      colors,
      marks: element,
    }),
  ]
  let fits = false
  const tell = () => read.set(shown ? { columns: fits, figures } : undefined)
  const strip = yield* makeChartStrip({
    chart,
    element,
    layout: (plot) => {
      const fitted = shown && plot >= PLOT_LEAST_PX
      if (fitted !== fits) {
        fits = fitted
        tell()
      }
      return {
        columns: fitted ? columns : [],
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
    let frame = 0
    const work = () => {
      frame = 0
      rows = Effect.runSync(dayProfiles(store.footprints(), minute))
      figures = Effect.runSync(dayFigures(rows))
      tell()
      strip.redraw()
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(work)
    }
    work()
    const stopStore = store.subscribe(schedule)
    const stopSettings = onSettings(strip.redraw)
    const stopCursor = cursor?.subscribe(() => {
      const next = minuteNow()
      if (next === minute) return
      minute = next
      schedule()
    })
    return () => {
      stopStore()
      stopSettings()
      stopCursor?.()
      cancelAnimationFrame(frame)
      read.set(undefined)
    }
  }
  return { strip, follow }
})
