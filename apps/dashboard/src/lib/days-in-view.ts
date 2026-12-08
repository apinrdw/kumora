// The days in view on the Broker inventory chart (spec apinrdw/kumora#938,
// "Zoom and pan in time, within the Range"): a view is a span of the time
// axis in days, day d's column running from d − 0.5 to d + 0.5, and it never
// leaves the Range's first and last day.
import { Effect } from "effect"

import type { DaySpan } from "@/lib/broker-inventory"

// A span of the time axis, in days.
export interface View {
  readonly from: number
  readonly to: number
}

// How far a view may miss the Range's edges and still show all of it.
const HAIR = 1e-3

/**
 * `view` moved inside a Range of `days` days, its width kept, or the whole
 * Range when it is wider.
 */
export const clampView = (view: View, days: number) =>
  Effect.sync((): View => {
    const [least, most] = [-0.5, Math.max(-0.5, days - 0.5)]
    const width = Math.min(view.to - view.from, most - least)
    const from = Math.max(least, Math.min(view.from, most - width))
    return { from, to: from + width }
  })

/**
 * The first and last day whose middle `view` shows, held to a Range of
 * `days` days; a view narrower than a day names the day it sits in.
 */
export const daysInView = (view: View, days: number) =>
  Effect.sync((): DaySpan => {
    const hold = (day: number) => Math.max(0, Math.min(days - 1, day))
    const [first, last] = [
      hold(Math.ceil(view.from)),
      hold(Math.floor(view.to)),
    ]
    if (first <= last) return [first, last]
    const middle = hold(Math.round((view.from + view.to) / 2))
    return [middle, middle]
  })

/** Whether `view` shows every day of a Range of `days` days. */
export const showsAll = (view: View, days: number) =>
  Effect.sync(() => view.from <= -0.5 + HAIR && view.to >= days - 0.5 - HAIR)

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
