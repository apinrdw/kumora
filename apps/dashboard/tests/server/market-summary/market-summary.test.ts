// Market Summary's read (spec apinrdw/kumora#1045): which day it shows, and
// each part's state, from the Day closes a memory DayCloseDb holds.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import type { DayClose } from "@/lib/market-summary"
import { writeDayClose } from "@/server/day-close/db"
import { marketSummaryRead } from "@/server/market-summary/market-summary"

import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

// A memory DayCloseDb, beside the HoldingsDb whose stock_sector the
// sectors part reads.
const memoryDbs = () => {
  const db = memoryDayCloseDb()
  const holdings = memoryHoldingsDb()
  return { holdings, layer: Layer.merge(db.layer, holdings.layer) }
}

const FRIDAY = WibDate.make("2026-11-06")
const MONDAY = WibDate.make("2026-11-09")

const wib = (day: string, time: string) =>
  DateTime.makeUnsafe(`${day}T${time}+07:00`)

const close = (
  code: string,
  last: number,
  previousClose: number
): DayClose => ({
  code: StockCode.make(code),
  last,
  previousClose,
  open: previousClose,
  high: Math.max(last, previousClose),
  low: Math.min(last, previousClose),
  value: 2e9,
  volume: 1_000,
  frequency: 50,
  regularValue: 2e9,
})

// A code as a ranked list holds it, with `close`'s figures.
const ranked = (code: string, last: number, changePercent: number) => ({
  code: StockCode.make(code),
  last,
  changePercent,
  value: 2e9,
  volume: 1_000,
  frequency: 50,
})

// Every code ties under each ranking, so Most active lists them A to Z.
const activeOrder = [
  ranked("ASII", 5_000, 0),
  ranked("BBCA", 8_100, 1.25),
  ranked("BBRI", 4_200, 5),
  ranked("TLKM", 2_850, -5),
]

const sealed = (
  day: WibDate,
  ihsgClose: number,
  closes: ReadonlyArray<DayClose>
) => writeDayClose({ day, ihsgClose, closes })

describe("Market Summary's day", () => {
  it.effect(
    "with no Day close yet, says the first summary comes after the next close",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide(db.layer)
        )
        assert.strictEqual(summary._tag, "NoDayClose")
      })
  )

  it.effect(
    "before today's seal, shows the trading day before and notes today's comes after the close",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        yield* sealed(WibDate.make("2026-11-05"), 7_000, []).pipe(
          Effect.provide(db.layer)
        )
        yield* sealed(FRIDAY, 7_070, [
          close("BBCA", 8_100, 8_000),
          close("TLKM", 2_850, 3_000),
          close("ASII", 5_000, 5_000),
          close("BBRI", 4_200, 4_000),
        ]).pipe(Effect.provide(db.layer))
        const summary = yield* marketSummaryRead(wib(MONDAY, "10:00:00")).pipe(
          Effect.provide(db.layer)
        )
        assert.deepStrictEqual(summary, {
          _tag: "Day",
          day: FRIDAY,
          todayPending: true,
          // Until 17:01 WIB, when today's Day close has landed.
          refreshIn: 7 * 3_600_000 + 60_000,
          parts: {
            ihsg: {
              state: "ready",
              value: { close: 7_070, change: 70, changePercent: 1 },
            },
            breadth: {
              state: "ready",
              value: { up: 2, down: 1, unchanged: 1 },
            },
            gainersAndLosers: {
              state: "ready",
              value: {
                gainers: [
                  ranked("BBRI", 4_200, 5),
                  ranked("BBCA", 8_100, 1.25),
                ],
                losers: [ranked("TLKM", 2_850, -5)],
              },
            },
            mostActive: {
              state: "ready",
              value: {
                value: activeOrder,
                volume: activeOrder,
                frequency: activeOrder,
              },
            },
            sectors: {
              state: "ready",
              value: [
                {
                  sector: "Unclassified",
                  change: 0.3125,
                  value: 8e9,
                  breadth: { up: 2, down: 1, unchanged: 1 },
                },
              ],
            },
          },
        })
      })
  )

  it.effect("after today's seal, shows today", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
        Effect.provide(db.layer)
      )
      yield* sealed(MONDAY, 6_930, [close("BBCA", 7_900, 8_000)]).pipe(
        Effect.provide(db.layer)
      )
      const summary = yield* marketSummaryRead(wib(MONDAY, "17:01:30")).pipe(
        Effect.provide(db.layer)
      )
      assert.strictEqual(summary._tag === "Day" && summary.day, MONDAY)
      assert.strictEqual(summary._tag === "Day" && summary.todayPending, false)
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.breadth, {
        state: "ready",
        value: { up: 0, down: 1, unchanged: 0 },
      })
    })
  )

  it.effect(
    "on a weekend, shows the last trading day with no note about today",
    () =>
      Effect.gen(function* () {
        const db = memoryDbs()
        yield* sealed(FRIDAY, 7_000, [close("BBCA", 8_000, 7_900)]).pipe(
          Effect.provide(db.layer)
        )
        const summary = yield* marketSummaryRead(
          wib("2026-11-07", "10:00:00")
        ).pipe(Effect.provide(db.layer))
        assert.strictEqual(summary._tag === "Day" && summary.day, FRIDAY)
        assert.strictEqual(
          summary._tag === "Day" && summary.todayPending,
          false
        )
      })
  )

  it.effect("IHSG is unavailable for a day that kept no IHSG close", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      yield* writeDayClose({
        day: FRIDAY,
        ihsgClose: undefined,
        closes: [close("BBCA", 8_000, 7_900)],
      }).pipe(Effect.provide(db.layer))
      const summary = yield* marketSummaryRead(
        wib("2026-11-07", "10:00:00")
      ).pipe(Effect.provide(db.layer))
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.ihsg, {
        state: "unavailable",
      })
    })
  )
})

describe("Market Summary's sectors", () => {
  it.effect("groups the day's codes by their stock_sector sector", () =>
    Effect.gen(function* () {
      const db = memoryDbs()
      const sector = db.holdings.database.prepare(
        "INSERT INTO stock_sector VALUES (?, ?, 'sub', 'industry', 'sub industry', '2026-11-05T15:00:00.000Z')"
      )
      sector.run("BBCA", "Financials")
      sector.run("BBRI", "Financials")
      sector.run("ADRO", "Energy")
      yield* sealed(FRIDAY, 7_000, [
        close("BBCA", 8_100, 8_000),
        close("BBRI", 3_900, 4_000),
        close("ADRO", 2_100, 2_000),
        close("GOTO", 55, 50),
      ]).pipe(Effect.provide(db.layer))
      const summary = yield* marketSummaryRead(
        wib("2026-11-07", "10:00:00")
      ).pipe(Effect.provide(db.layer))
      assert.deepStrictEqual(summary._tag === "Day" && summary.parts.sectors, {
        state: "ready",
        value: [
          {
            sector: "Energy",
            change: 5,
            value: 2e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
          {
            sector: "Financials",
            change: -0.625,
            value: 4e9,
            breadth: { up: 1, down: 1, unchanged: 0 },
          },
          {
            sector: "Unclassified",
            change: 10,
            value: 2e9,
            breadth: { up: 1, down: 0, unchanged: 0 },
          },
        ],
      })
    })
  )
})
