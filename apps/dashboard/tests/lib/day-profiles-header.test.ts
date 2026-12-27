import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { dayFiguresLine, dayFiguresSummary } from "@/lib/day-profiles-header"

const BUSY = { lots: 1_234_567, poc: 5_025, low: 4_990, high: 5_100 }
const ONE_PRICE = { lots: 3, poc: 505, low: 505, high: 505 }

describe("the day's figures over the candles", () => {
  it.effect("give the lots, the POC and the value area's two prices", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresLine(BUSY)).toEqual([
        "Day 1,234,567 lots",
        "POC 5,025",
        "Value area 4,990–5,100",
      ])
      expect(yield* dayFiguresLine(ONE_PRICE)).toEqual([
        "Day 3 lots",
        "POC 505",
        "Value area 505",
      ])
    })
  )

  it.effect("have no prices before the day's first lot", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresLine(undefined)).toEqual([
        "Day 0 lots",
        "POC —",
        "Value area —",
      ])
    })
  )
})

describe("the day's figures for a screen reader", () => {
  it.effect("are a sentence of the same figures", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresSummary(BUSY)).toBe(
        "Day so far: 1,234,567 lots, POC 5,025, value area 4,990 to 5,100"
      )
      expect(yield* dayFiguresSummary(ONE_PRICE)).toBe(
        "Day so far: 3 lots, POC 505, value area 505"
      )
      expect(yield* dayFiguresSummary(undefined)).toBe("Day so far: no lots")
    })
  )
})
