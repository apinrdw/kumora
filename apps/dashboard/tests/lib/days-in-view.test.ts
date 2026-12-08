import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import {
  clampView,
  daysInView,
  showsAll,
  viewInRange,
} from "@/lib/days-in-view"

// Ten days on the axis, day d's column running from d − 0.5 to d + 0.5. A
// view is Lightweight Charts 5.2.1's visible logical range: it draws bar i
// at x = width − (to − i + 0.5) · width / (to − from + 1), so the bars
// `from` and `to` sit half a bar inside the plot's edges, and the view
// shows the axis from `from − 0.5` to `to + 0.5`. With both edges fixed, the
// library holds it inside bars 0 to 9.
const DAYS = 10

const clamp = (from: number, to: number) =>
  Effect.runSync(clampView({ from, to }, DAYS))

describe("clampView", () => {
  test("leaves a view inside the Range as it is", () => {
    expect(clamp(2.5, 6.5)).toStrictEqual({ from: 2.5, to: 6.5 })
    expect(clamp(0, 9)).toStrictEqual({ from: 0, to: 9 })
  })

  test("pushes a view past the newest day back to it, keeping its width", () => {
    expect(clamp(7.5, 12.5)).toStrictEqual({ from: 4, to: 9 })
  })

  test("pushes a view before the oldest day forward to it, keeping its width", () => {
    expect(clamp(-3.5, 1.5)).toStrictEqual({ from: 0, to: 5 })
  })

  test("shrinks a view wider than the Range to the whole Range", () => {
    expect(clamp(-4, 14)).toStrictEqual({ from: 0, to: 9 })
  })

  test("holds a view on a Range of no days at nothing", () => {
    expect(Effect.runSync(clampView({ from: 0, to: 5 }, 0))).toStrictEqual({
      from: 0,
      to: 0,
    })
  })
})

describe("daysInView", () => {
  test("names the first and last day whose middle the view shows, half a bar past each bound", () => {
    // Day 2's middle at x ≈ 18 and day 7's at x ≈ 980 on a 1,000 px plot.
    expect(
      Effect.runSync(daysInView({ from: 2.4, to: 6.6 }, DAYS))
    ).toStrictEqual([2, 7])
    // Day 2's middle a pixel left of the plot, day 7's on its last pixel.
    expect(
      Effect.runSync(daysInView({ from: 2.5, to: 6.5 }, DAYS))
    ).toStrictEqual([3, 7])
  })

  test("names every day of the whole Range, as fitting it leaves the view", () => {
    expect(Effect.runSync(daysInView({ from: 0, to: 9 }, DAYS))).toStrictEqual([
      0, 9,
    ])
  })

  test("holds to the Range's first and last day", () => {
    expect(
      Effect.runSync(daysInView({ from: -3, to: 20 }, DAYS))
    ).toStrictEqual([0, 9])
  })

  test("names at least the day the view sits in, however narrow", () => {
    expect(
      Effect.runSync(daysInView({ from: 4.6, to: 4.9 }, DAYS))
    ).toStrictEqual([5, 5])
  })
})

describe("showsAll", () => {
  test("is true for the whole Range, as fitting it leaves the view, within a hair", () => {
    expect(Effect.runSync(showsAll({ from: 0, to: 9 }, DAYS))).toBe(true)
    expect(Effect.runSync(showsAll({ from: 0.0001, to: 8.9999 }, DAYS))).toBe(
      true
    )
  })

  test("is false once a day is out of view", () => {
    expect(Effect.runSync(showsAll({ from: 1, to: 9 }, DAYS))).toBe(false)
  })
})

describe("viewInRange", () => {
  test("is the days in view, while the Range holds them", () => {
    expect(Effect.runSync(viewInRange([2, 5], DAYS))).toStrictEqual([2, 5])
  })

  test("is the whole Range before the chart tells a view, or once it holds the view no longer", () => {
    expect(Effect.runSync(viewInRange(undefined, DAYS))).toStrictEqual([0, 9])
    expect(Effect.runSync(viewInRange([2, 12], DAYS))).toStrictEqual([0, 9])
  })

  test("is no days for an empty Range", () => {
    expect(Effect.runSync(viewInRange([2, 5], 0))).toBeUndefined()
  })
})
