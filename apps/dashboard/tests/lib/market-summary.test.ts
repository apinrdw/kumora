import { describe, expect, it } from "@effect/vitest"
import { StockCode, WibDate, type Sector } from "@workspace/relay"
import { Effect } from "effect"

import {
  breadthOf,
  ihsgOf,
  sectorsOf,
  type DayClose,
} from "@/lib/market-summary"

// A Monday; the trading day before is Friday 2026-11-06.
const DAY = WibDate.make("2026-11-09")
const FRIDAY = WibDate.make("2026-11-06")

// A code's Day close at `last`, against `previousClose` when given.
const close = (
  code: string,
  last: number,
  previousClose: number | undefined,
  frequency = 10
): DayClose => ({
  code: StockCode.make(code),
  last,
  ...(previousClose === undefined ? {} : { previousClose }),
  open: last,
  high: last,
  low: last,
  value: last * 100 * frequency,
  volume: frequency,
  frequency,
  regularValue: last * 100 * frequency,
})

describe("Market Summary's Breadth", () => {
  it.effect(
    "counts codes Up, Down and Unchanged against the exchange's previous close",
    () =>
      Effect.gen(function* () {
        const breadth = yield* breadthOf([
          close("BBCA", 8_100, 8_000),
          close("BBRI", 4_100, 4_000),
          close("TLKM", 2_900, 3_000),
          close("ASII", 5_000, 5_000),
          close("UNVR", 2_000, 2_000),
          close("GOTO", 60, 50),
        ])
        expect(breadth).toEqual({ up: 3, down: 1, unchanged: 2 })
      })
  )

  it.effect("leaves out a code with no trade or no previous close", () =>
    Effect.gen(function* () {
      const breadth = yield* breadthOf([
        close("BBCA", 8_100, 8_000),
        // No previous close: a new listing, or a day no frame carried one.
        close("NEWS", 200, undefined),
        // Listed with a frame but no trade.
        close("SLPT", 50, 40, 0),
      ])
      expect(breadth).toEqual({ up: 1, down: 0, unchanged: 0 })
    })
  )
})

describe("Market Summary's IHSG", () => {
  it.effect(
    "changes from the trading day before's close when that day kept one",
    () =>
      Effect.gen(function* () {
        expect(
          yield* ihsgOf(DAY, 7_150, { day: FRIDAY, ihsgClose: 7_000 })
        ).toEqual({ close: 7_150, change: 150, changePercent: 150 / 70 })
      })
  )

  it.effect(
    "has no change when the day before kept no close, or isn't the trading day before",
    () =>
      Effect.gen(function* () {
        expect(yield* ihsgOf(DAY, 7_150, undefined)).toEqual({
          close: 7_150,
        })
        expect(
          yield* ihsgOf(DAY, 7_150, { day: FRIDAY, ihsgClose: undefined })
        ).toEqual({ close: 7_150 })
        // A trading day between them kept no Day close.
        expect(
          yield* ihsgOf(DAY, 7_150, {
            day: WibDate.make("2026-11-05"),
            ihsgClose: 7_000,
          })
        ).toEqual({ close: 7_150 })
      })
  )

  it.effect("is absent when the day kept no IHSG close", () =>
    Effect.gen(function* () {
      expect(
        yield* ihsgOf(DAY, undefined, { day: FRIDAY, ihsgClose: 7_000 })
      ).toBeUndefined()
    })
  )
})

// A code's Day close at `last` against `previousClose`, with its day value.
const traded = (
  code: string,
  last: number,
  previousClose: number | undefined,
  value: number
): DayClose => ({
  ...close(code, last, previousClose, value === 0 ? 0 : 10),
  value,
  regularValue: value,
})

const SECTORS = {
  BBCA: "Financials",
  BBRI: "Financials",
  ADRO: "Energy",
  MEDC: "Energy",
  KLBF: "Healthcare",
} as const

const sectorOf = (code: StockCode) =>
  (SECTORS as Record<string, Sector | undefined>)[code]

describe("Market Summary's Sector change", () => {
  it.effect(
    "weights each sector's codes' change by their day value, with its total value and Breadth",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            // +1.25% on Rp3 B and -2.5% on Rp1 B: +0.3125%.
            traded("BBCA", 8_100, 8_000, 3e9),
            traded("BBRI", 3_900, 4_000, 1e9),
            // +5% and unchanged, on equal value: +2.5%.
            traded("ADRO", 2_100, 2_000, 5e8),
            traded("MEDC", 1_000, 1_000, 5e8),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Energy",
            change: 2.5,
            value: 1e9,
            breadth: { up: 1, down: 0, unchanged: 1 },
          },
          {
            sector: "Financials",
            change: 0.3125,
            value: 4e9,
            breadth: { up: 1, down: 1, unchanged: 0 },
          },
        ])
      })
  )

  it.effect(
    "puts codes with no sector under Unclassified, last whatever its change",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            traded("GOTO", 55, 50, 2e9),
            traded("BBRI", 3_900, 4_000, 1e9),
            traded("NEWS", 200, 160, 1e9),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Financials",
            change: -2.5,
            value: 1e9,
            breadth: { up: 0, down: 1, unchanged: 0 },
          },
          {
            sector: "Unclassified",
            // +10% on Rp2 B and +25% on Rp1 B.
            change: 15,
            value: 3e9,
            breadth: { up: 2, down: 0, unchanged: 0 },
          },
        ])
      })
  )

  it.effect(
    "leaves a code with no previous close out of the change and Breadth but in the value, and a sector with no change after the rest",
    () =>
      Effect.gen(function* () {
        const sectors = yield* sectorsOf(
          [
            // A new listing: no previous close.
            traded("KLBF", 1_500, undefined, 2e9),
            traded("BBCA", 8_100, 8_000, 1e9),
            traded("BBRI", 4_400, undefined, 3e9),
            // Listed, no trade: no value, so no weight.
            traded("ADRO", 2_000, 2_000, 0),
          ],
          sectorOf
        )
        expect(sectors).toEqual([
          {
            sector: "Financials",
            change: 1.25,
            value: 4e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
          {
            sector: "Energy",
            value: 0,
            breadth: { up: 0, down: 0, unchanged: 0 },
          },
          {
            sector: "Healthcare",
            value: 2e9,
            breadth: { up: 0, down: 0, unchanged: 0 },
          },
        ])
      })
  )
})
