// The day profiles beside the candles (spec apinrdw/kumora#1210): the strip of
// columns over the candle chart's right edge, and the selected code's trading
// day so far, or up to a recorded day's cursor, that they draw. Loaded only
// with chart-canvas.tsx, in the browser.
import { MINUTE_MS } from "@workspace/relay"
import { Effect } from "effect"
import type { IChartApi } from "lightweight-charts"

import {
  columnPx,
  dayProfiles,
  profileGroups,
  type ProfileRow,
} from "@/lib/day-profiles"

import type { CandleStore } from "./candle-store"
import { makeChartStrip, type StripColumn } from "./chart-strip"
import type { ReplayCursor } from "./replay-cursor"

// The narrowest plot the columns show on: below it the candles need its whole
// width.
const PLOT_LEAST_PX = 480

// The Volume column: a gray bar per row, its length the row's share of the
// day's largest. What it last drew goes on `marks` for the page e2e, each
// row as `price:lots`.
const volumeColumn = (
  rows: () => ReadonlyArray<ProfileRow>,
  color: string,
  marks: HTMLElement
) =>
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
        context.fillStyle = color
        for (const { bottom, top, lots } of drawn.groups) {
          const above = Math.round(y(top))
          // A pixel between rows, once they are tall enough to spare it.
          const height = Math.max(1, Math.round(y(bottom)) - above)
          const gap = height > 4 * vertical ? Math.round(vertical) : 0
          context.fillRect(
            start,
            above,
            Math.max(1, Math.round((lots / drawn.most) * full)),
            height - gap
          )
        }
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
  colors,
}: {
  readonly chart: IChartApi
  readonly element: HTMLElement
  readonly store: CandleStore
  readonly cursor: ReplayCursor | undefined
  // Whether the code has day profiles at all: an index, with no footprint, has
  // none at any width.
  readonly shown: boolean
  readonly colors: {
    readonly volume: string
    readonly ground: string
    readonly edge: string
    readonly text: string
  }
}) {
  let rows: ReadonlyArray<ProfileRow> = []
  const columns = [yield* volumeColumn(() => rows, colors.volume, element)]
  const strip = yield* makeChartStrip({
    chart,
    element,
    layout: (plot) => ({
      columns: shown && plot >= PLOT_LEAST_PX ? columns : [],
      columnPx: Effect.runSync(columnPx(plot)),
    }),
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
      strip.redraw()
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(work)
    }
    work()
    const stopStore = store.subscribe(schedule)
    const stopCursor = cursor?.subscribe(() => {
      const next = minuteNow()
      if (next === minute) return
      minute = next
      schedule()
    })
    return () => {
      stopStore()
      stopCursor?.()
      cancelAnimationFrame(frame)
    }
  }
  return { strip, follow }
})
