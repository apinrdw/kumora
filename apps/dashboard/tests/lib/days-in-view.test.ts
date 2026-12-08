import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import {
  clampView,
  daysInView,
  showsAll,
  viewInRange,
} from "@/lib/days-in-view"

// Ten days on the axis: day d's column runs from d − 0.5 to d + 0.5.
const DAYS = 10

const clamp = (from: number, to: number) =>
  Effect.runSync(clampView({ from, to }, DAYS))

describe("clampView", () => {
  test("leaves a view inside the Range as it is", () => {
    expect(clamp(2.5, 6.5)).toStrictEqual({ from: 2.5, to: 6.5 })
  })

  test("pushes a view past the newest day back to it, keeping its width", () => {
    expect(clamp(7.5, 12.5)).toStrictEqual({ from: 4.5, to: 9.5 })
  })

  test("pushes a view before the oldest day forward to it, keeping its width", () => {
    expect(clamp(-3.5, 1.5)).toStrictEqual({ from: -0.5, to: 4.5 })
  })

  test("shrinks a view wider than the Range to the whole Range", () => {
    expect(clamp(-4, 14)).toStrictEqual({ from: -0.5, to: 9.5 })
  })

  test("holds a view on a Range of no days at nothing", () => {
    expect(Effect.runSync(clampView({ from: 0, to: 5 }, 0))).toStrictEqual({
      from: -0.5,
      to: -0.5,
    })
  })
})

describe("daysInView", () => {
  test("names the first and last day whose middle the view shows", () => {
    expect(
      Effect.runSync(daysInView({ from: 2.4, to: 6.6 }, DAYS))
    ).toStrictEqual([3, 6])
    expect(
      Effect.runSync(daysInView({ from: 2.5, to: 6.5 }, DAYS))
    ).toStrictEqual([3, 6])
  })

  test("holds to the Range's first and last day", () => {
    expect(
      Effect.runSync(daysInView({ from: -0.5, to: 9.5 }, DAYS))
    ).toStrictEqual([0, 9])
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
  test("is true for the whole Range, within a hair", () => {
    expect(Effect.runSync(showsAll({ from: -0.5, to: 9.5 }, DAYS))).toBe(true)
    expect(Effect.runSync(showsAll({ from: -0.4999, to: 9.4999 }, DAYS))).toBe(
      true
    )
  })

  test("is false once a day is out of view", () => {
    expect(Effect.runSync(showsAll({ from: 0.5, to: 9.5 }, DAYS))).toBe(false)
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
