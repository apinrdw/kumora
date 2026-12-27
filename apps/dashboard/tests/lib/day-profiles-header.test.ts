import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import {
  dayFiguresLine,
  dayFiguresSummary,
  pointedLine,
} from "@/lib/day-profiles-header"

const BUSY = {
  lots: 1_234_567,
  poc: 5_025,
  low: 4_990,
  high: 5_100,
  mostTpos: 11,
}
const ONE_PRICE = { lots: 3, poc: 505, low: 505, high: 505, mostTpos: 0 }

describe("the day's figures over the candles", () => {
  it.effect("give the lots, the POC and the value area's two prices", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresLine(BUSY)).toEqual([
        "Day 1,234,567 lots",
        "POC 5,025",
        "Value area 4,990–5,100",
        "Most TPOs 11",
      ])
      expect(yield* dayFiguresLine(ONE_PRICE)).toEqual([
        "Day 3 lots",
        "POC 505",
        "Value area 505",
        "Most TPOs 0",
      ])
    })
  )

  it.effect("have no prices before the day's first lot", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresLine(undefined)).toEqual([
        "Day 0 lots",
        "POC —",
        "Value area —",
        "Most TPOs —",
      ])
    })
  )
})

describe("a pointed price's figures over the candles", () => {
  it.effect("give its lots, both sides, Delta and TPO, in their colours", () =>
    Effect.gen(function* () {
      const lineOf = (buy: number, sell: number, lots = buy + sell) =>
        pointedLine({
          price: 5_025,
          traded: { lots, buy, sell, delta: buy - sell, tpos: 3 },
        })
      expect(yield* lineOf(1_200, 34_000, 36_000)).toEqual([
        { text: "At 5,025", tone: "flat" },
        { text: "Vol 36,000", tone: "flat" },
        { text: "Buy 1,200", tone: "up" },
        { text: "Sell 34,000", tone: "down" },
        { text: "Δ −32,800", tone: "down" },
        { text: "TPO 3", tone: "flat" },
      ])
      expect((yield* lineOf(9, 2))[4]).toEqual({ text: "Δ +7", tone: "up" })
      expect((yield* lineOf(2, 2))[4]).toEqual({ text: "Δ 0", tone: "flat" })
    })
  )

  it.effect("say so where nothing traded", () =>
    Effect.gen(function* () {
      expect(yield* pointedLine({ price: 505, traded: undefined })).toEqual([
        { text: "At 505", tone: "flat" },
        { text: "No trades at this price", tone: "flat" },
      ])
    })
  )
})

describe("the day's figures for a screen reader", () => {
  it.effect("are a sentence of the same figures", () =>
    Effect.gen(function* () {
      expect(yield* dayFiguresSummary(BUSY)).toBe(
        "Day so far: 1,234,567 lots, POC 5,025, value area 4,990 to 5,100, most TPOs 11"
      )
      expect(yield* dayFiguresSummary(ONE_PRICE)).toBe(
        "Day so far: 3 lots, POC 505, value area 505, most TPOs 0"
      )
      expect(yield* dayFiguresSummary(undefined)).toBe("Day so far: no lots")
    })
  )
})
