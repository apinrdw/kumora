import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { placeLabel, pointedLabels } from "@/lib/pointed-labels"

describe("a pointed price's figures on the day profiles' columns", () => {
  it.effect("are its lots, Delta and TPO, in full and shorter", () =>
    Effect.gen(function* () {
      const labelsOf = (lots: number, delta: number) =>
        pointedLabels({ lots, buy: 0, sell: 0, delta, tpos: 15 })
      expect(yield* labelsOf(625_243, -57_085)).toEqual({
        volume: { full: "625,243", tight: "625K", tone: "flat" },
        delta: { full: "−57,085", tight: "−57K", tone: "down" },
        tpo: { full: "15", tight: "15", tone: "flat" },
      })
      expect((yield* labelsOf(999_950, 9_870)).volume.tight).toBe("1M")
      expect((yield* labelsOf(999_950, 9_870)).delta).toEqual({
        full: "+9,870",
        tight: "+9.9K",
        tone: "up",
      })
      expect((yield* labelsOf(4, 0)).delta).toEqual({
        full: "0",
        tight: "0",
        tone: "flat",
      })
    })
  )
})

describe("a figure's place in its column", () => {
  const LONG = { full: 50, tight: 30 }

  it.effect("is past its bar's end, or back over it at the column's edge", () =>
    Effect.gen(function* () {
      const placeAt = (at: number, width = 150) =>
        placeLabel({ width, at, side: "right" }, LONG)
      expect(yield* placeAt(40)).toEqual({ text: "full", left: 43 })
      expect(yield* placeAt(97)).toEqual({ text: "full", left: 100 })
      expect(yield* placeAt(146)).toEqual({ text: "full", left: 100 })
      // A phone's column.
      expect(yield* placeAt(20, 38)).toEqual({ text: "tight", left: 8 })
      expect(yield* placeAt(8, 34)).toEqual({ text: "tight", left: 5 })
    })
  )

  it.effect("is on the side of Delta's middle its bar leaves free", () =>
    Effect.gen(function* () {
      const placeOn = (side: "left" | "right", width: number) =>
        placeLabel({ width, at: width / 2, side }, LONG)
      expect(yield* placeOn("left", 150)).toEqual({ text: "full", left: 22 })
      expect(yield* placeOn("right", 150)).toEqual({ text: "full", left: 78 })
      // Over the middle line, rather than shortened.
      expect(yield* placeOn("left", 61)).toEqual({ text: "full", left: 5 })
      expect(yield* placeOn("right", 61)).toEqual({ text: "full", left: 11 })
      expect(yield* placeOn("left", 38)).toEqual({ text: "tight", left: 5 })
      expect(yield* placeOn("right", 38)).toEqual({ text: "tight", left: 8 })
    })
  )
})
