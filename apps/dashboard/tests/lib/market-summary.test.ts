import { describe, expect, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import {
  breadthOf,
  foreignFlowOf,
  ihsgOf,
  type CodeTotal,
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

// One code's day with one investor type, in rupiah.
const flow = (
  code: string,
  investorType: "D" | "F",
  buyValue: number,
  sellValue: number
): CodeTotal => ({
  code: StockCode.make(code),
  investorType,
  buyValue,
  sellValue,
})

describe("Market Summary's Foreign flow", () => {
  it.effect(
    "sums the foreign rows into buy, sell and net, for the market and per code",
    () =>
      Effect.gen(function* () {
        const flowed = yield* foreignFlowOf([
          flow("BBCA", "F", 900, 400),
          flow("BBCA", "D", 5_000, 5_000),
          flow("TLKM", "F", 100, 300),
          // Domestic only: no foreign row, in neither list.
          flow("ASII", "D", 70, 10),
          // Foreign, bought and sold alike: in neither list.
          flow("GOTO", "F", 50, 50),
        ])
        expect(flowed).toStrictEqual({
          buy: 1_050,
          sell: 750,
          net: 300,
          netBuys: [{ code: "BBCA", buy: 900, sell: 400, net: 500 }],
          netSells: [{ code: "TLKM", buy: 100, sell: 300, net: -200 }],
        })
      })
  )

  it.effect(
    "lists the ten largest net buys and net sells, ties by code A to Z",
    () =>
      Effect.gen(function* () {
        // B01..B12 net-buy 1..12; S01..S12 net-sell 1..12; BX ties B12.
        const codes = Array.from({ length: 12 }, (_, at) => at + 1)
        const pad = (n: number) => String(n).padStart(2, "0")
        const flowed = yield* foreignFlowOf([
          ...codes.map((n) => flow(`B${pad(n)}`, "F", n, 0)),
          ...codes.map((n) => flow(`S${pad(n)}`, "F", 0, n)),
          flow("BX", "F", 12, 0),
          flow("AX", "F", 0, 12),
        ])
        expect(flowed.netBuys.map(({ code }) => code)).toStrictEqual([
          "B12",
          "BX",
          "B11",
          "B10",
          "B09",
          "B08",
          "B07",
          "B06",
          "B05",
          "B04",
        ])
        expect(flowed.netSells.map(({ code }) => code)).toStrictEqual([
          "AX",
          "S12",
          "S11",
          "S10",
          "S09",
          "S08",
          "S07",
          "S06",
          "S05",
          "S04",
        ])
      })
  )
})
