// The days in view on the Broker inventory chart (spec apinrdw/kumora#938,
// "Zoom and pan in time, within the Range"). Day d's column runs from
// d − 0.5 to d + 0.5 on the time axis, and a view never leaves the Range's
// first and last day.
import { Effect } from "effect"

import type { DaySpan } from "@/lib/broker-inventory"

// A view: Lightweight Charts' visible logical range, in days.
export interface View {
  readonly from: number
  readonly to: number
}

// How far a view may miss the Range's edges and still show all of it.
const HAIR = 1e-3

// The span of the time axis `view` shows. Lightweight Charts 5.2.1 draws
// bar i at x = width − (to − i + 0.5) · width / (to − from + 1), so the bars
// `from` and `to` sit half a bar inside the plot's edges. The only place a
// view becomes days.
const axisSpan = (view: View): View => ({
  from: view.from - 0.5,
  to: view.to + 0.5,
})

/**
 * `view` moved inside a Range of `days` days, its width kept, or the whole
 * Range when it is wider: as the library leaves it with both edges fixed.
 */
export const clampView = (view: View, days: number) =>
  Effect.sync((): View => {
    const span = axisSpan(view)
    const [least, most] = [-0.5, Math.max(0.5, days - 0.5)]
    const width = Math.min(span.to - span.from, most - least)
    const from = Math.max(least, Math.min(span.from, most - width))
    return { from: from + 0.5, to: from + width - 0.5 }
  })

/**
 * The first and last day whose middle `view` shows, held to a Range of
 * `days` days. A day whose middle sits on the plot's left edge is a pixel
 * off it; one on its right edge is on its last pixel.
 */
export const daysInView = (view: View, days: number) =>
  Effect.sync((): DaySpan => {
    const span = axisSpan(view)
    const hold = (day: number) => Math.max(0, Math.min(days - 1, day))
    return [hold(Math.floor(span.from) + 1), hold(Math.floor(span.to))]
  })

/** Whether `view` shows every day of a Range of `days` days. */
export const showsAll = (view: View, days: number) =>
  Effect.sync(() => {
    const span = axisSpan(view)
    return span.from <= -0.5 + HAIR && span.to >= days - 0.5 - HAIR
  })

/**
 * The days in view, or the whole Range of `days` days while the chart has
 * told none, or told days the Range no longer holds.
 */
export const viewInRange = (view: DaySpan | undefined, days: number) =>
  Effect.succeed<DaySpan | undefined>(
    days === 0
      ? undefined
      : view === undefined || view[1] >= days
        ? [0, days - 1]
        : view
  )
