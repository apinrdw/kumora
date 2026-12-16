import { StockCode, type BookFigures } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { readBookFigures } from "@/lib/book-figures"
import { footprintColumns } from "@/lib/footprint"

import { seededDay } from "../support/seeded-day"

const UNTR = StockCode.make("UNTR")

describe("what a book reads from its figures", () => {
  it.effect(
    "has the footprint chart's VWAP, to the rupiah, at every minute of a day",
    () =>
      Effect.gen(function* () {
        const start = Date.parse("2026-11-09T08:58:00+07:00")
        const day = seededDay(974, UNTR, start, 330)
        const figures = {
          code: UNTR,
          value: 0,
          volume: 0,
          buyValue: 0,
          sellValue: 0,
        }
        const wrong: Array<string> = []
        for (let index = 0; index < 330; index += 1) {
          const candle = day.candles[index]!
          figures.value += candle.value
          figures.volume += candle.volume
          figures.buyValue += candle.buyValue
          figures.sellValue += candle.sellValue
          const line = (yield* footprintColumns(
            day.candles.slice(0, index + 1),
            day.footprints.slice(0, index + 1),
            Infinity
          )).at(-1)!.vwap!.mean
          const book = (yield* readBookFigures(figures)).vwap!
          if (Math.round(book) !== Math.round(line))
            wrong.push(`minute ${index}: book ${book}, line ${line}`)
        }
        expect(wrong).toEqual([])
      })
  )

  it.effect(
    "has a net flow of buy value less sell value, and the buy share of both",
    () =>
      Effect.gen(function* () {
        const figures: BookFigures = {
          code: UNTR,
          value: 2_004_500,
          volume: 20,
          buyValue: 705_500,
          sellValue: 299_000,
        }
        const values = yield* readBookFigures(figures)
        expect(values.vwap).toBe(1_002.25)
        expect(values.netFlow).toBe(406_500)
        expect(values.buyShare).toBeCloseTo(70.2339, 4)
      })
  )

  it.effect(
    "has no buy share before an aggressor trade, and nothing without figures",
    () =>
      Effect.gen(function* () {
        expect(
          yield* readBookFigures({
            code: UNTR,
            value: 1_000_000,
            volume: 10,
            buyValue: 0,
            sellValue: 0,
          })
        ).toEqual({
          vwap: 1_000,
          netFlow: 0,
          buyShare: undefined,
          rvol: undefined,
        })
        expect(yield* readBookFigures(undefined)).toEqual({
          vwap: undefined,
          netFlow: undefined,
          buyShare: undefined,
          rvol: undefined,
        })
      })
  )

  it.effect(
    "has a relative volume of today's volume over the baseline's, none without one",
    () =>
      Effect.gen(function* () {
        const figures: BookFigures = {
          code: UNTR,
          value: 3_000_000,
          volume: 30,
          buyValue: 0,
          sellValue: 0,
        }
        expect((yield* readBookFigures(figures)).rvol).toBeUndefined()
        expect(
          (yield* readBookFigures({ ...figures, baselineVolume: 8 })).rvol
        ).toBe(3.75)
        expect(
          (yield* readBookFigures({ ...figures, baselineVolume: 0 })).rvol
        ).toBeUndefined()
      })
  )
})
