import {
  IHSG,
  StockCode,
  WibDate,
  type Candle,
  type RecordedCandles,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"

import { readBookFigures } from "@/lib/book-figures"
import { footprintColumns } from "@/lib/footprint"
import { baselineVolumeAt } from "@/lib/volume-baseline"
import {
  bookFiguresAt,
  closeOf,
  dayStateAt,
  earlierBaseline,
  lastCloseAt,
} from "@/lib/recorded-day"

import { seededDay } from "../support/seeded-day"

const BBCA = StockCode.make("BBCA")

// BBCA's candle for the 2026-11-06 minute starting at `wib` (HH:MM).
function candle(wib: string, figures: Partial<Candle> = {}): Candle {
  return {
    code: BBCA,
    minute: DateTime.makeUnsafe(`2026-11-06T${wib}:00+07:00`),
    open: 9_000,
    high: 9_000,
    low: 9_000,
    close: 9_000,
    volume: 10,
    value: 9_000_000,
    buyValue: 0,
    sellValue: 0,
    frequency: 1,
    ...figures,
  }
}

const day: RecordedCandles = {
  code: BBCA,
  previousClose: 8_900,
  candles: [
    candle("09:00", { open: 8_950, high: 9_025, low: 8_925, close: 9_000 }),
    candle("09:01", { high: 9_100, close: 9_075, volume: 30, frequency: 4 }),
    candle("16:15", { low: 8_850, close: 8_875, volume: 5, value: 4_437_500 }),
  ],
}

describe("a recorded day's watchlist row", () => {
  it.effect("at the close it holds the whole day", () =>
    Effect.gen(function* () {
      expect(
        yield* dayStateAt(day, yield* closeOf(WibDate.make("2026-11-06")))
      ).toEqual({
        code: BBCA,
        last: 8_875,
        previousClose: 8_900,
        change: { amount: -25, percent: -25 / 89 },
        open: 8_950,
        high: 9_100,
        low: 8_850,
        volume: 45,
        value: 22_437_500,
        frequency: 6,
        asOf: DateTime.makeUnsafe("2026-11-06T16:16:00+07:00"),
        provenance: "Stockbit",
      })
    })
  )

  it.effect("a cursor counts its own minute and none after it", () =>
    Effect.gen(function* () {
      const state = yield* dayStateAt(
        day,
        DateTime.makeUnsafe("2026-11-06T09:01:30+07:00")
      )
      expect(state).toMatchObject({
        last: 9_075,
        change: { amount: 175, percent: 175 / 89 },
        high: 9_100,
        volume: 40,
        frequency: 5,
        asOf: DateTime.makeUnsafe("2026-11-06T09:02:00+07:00"),
      })
    })
  )

  it.effect("a code with no candle by the cursor has no figures yet", () =>
    Effect.gen(function* () {
      expect(
        yield* dayStateAt(day, DateTime.makeUnsafe("2026-11-06T08:59:59+07:00"))
      ).toBeUndefined()
      expect(
        yield* dayStateAt(
          { code: BBCA, candles: [] },
          yield* closeOf(WibDate.make("2026-11-06"))
        )
      ).toBeUndefined()
    })
  )

  it.effect(
    "without a previous close the row has no change, not one run from the open",
    () =>
      Effect.gen(function* () {
        const { previousClose: _, ...noClose } = day
        const state = yield* dayStateAt(
          noClose,
          yield* closeOf(WibDate.make("2026-11-06"))
        )
        expect(state).toMatchObject({ last: 8_875 })
        expect(state).not.toHaveProperty("previousClose")
        expect(state).not.toHaveProperty("change")
      })
  )
})

describe("the chart header's last close at the cursor", () => {
  const at = (wib: string) => DateTime.makeUnsafe(`2026-11-06T${wib}+07:00`)

  it.effect("is the latest candle's close at or before the cursor", () =>
    Effect.gen(function* () {
      expect(yield* lastCloseAt(day.candles, at("09:01:30"))).toBe(9_075)
      expect(yield* lastCloseAt(day.candles, at("12:00:00"))).toBe(9_075)
    })
  )

  it.effect("is none before the code's first candle, never a later close", () =>
    Effect.gen(function* () {
      expect(yield* lastCloseAt(day.candles, at("08:59:59"))).toBeUndefined()
    })
  )

  it.effect("without a cursor it is the last candle's close", () =>
    Effect.gen(function* () {
      expect(yield* lastCloseAt(day.candles, undefined)).toBe(8_875)
    })
  )
})

describe("the Order book's figures on a recorded day", () => {
  const at = (wib: string) => DateTime.makeUnsafe(`2026-11-06T${wib}+07:00`)
  const flow: RecordedCandles = {
    code: BBCA,
    previousClose: 8_900,
    candles: [
      // The opening auction's match: no side.
      candle("09:00", { volume: 10, value: 9_000_000 }),
      candle("09:01", {
        volume: 30,
        value: 27_150_000,
        buyValue: 18_100_000,
        sellValue: 9_050_000,
      }),
      candle("09:02", { volume: 5, value: 4_500_000, sellValue: 4_500_000 }),
    ],
  }

  it.effect("sum the candles up to the cursor's minute, its own included", () =>
    Effect.gen(function* () {
      expect(yield* bookFiguresAt(flow, at("09:01:30"))).toEqual({
        code: BBCA,
        value: 36_150_000,
        volume: 40,
        buyValue: 18_100_000,
        sellValue: 9_050_000,
      })
    })
  )

  it.effect(
    "are none before the code's first candle, and none for an index",
    () =>
      Effect.gen(function* () {
        expect(yield* bookFiguresAt(flow, at("08:59:59"))).toBeUndefined()
        expect(
          yield* bookFiguresAt(
            {
              code: IHSG,
              candles: [candle("09:00", { code: IHSG, volume: 1_000 })],
            },
            at("09:30:00")
          )
        ).toBeUndefined()
      })
  )

  it.effect(
    "carry the baseline's mean volume up to the cursor's minute, none before its days traded",
    () =>
      Effect.gen(function* () {
        // 5 days: 250 lots by 09:01, 100 of them in 09:00's minute.
        const baseline = {
          days: 5,
          curve: [
            [9 * 60 + 1, 250],
            [9 * 60 + 2, 300],
          ] as const,
        }
        const figures = yield* bookFiguresAt(flow, at("09:01:30"), baseline)
        expect(figures?.baselineVolume).toBe(50)
        expect((yield* readBookFigures(figures)).rvol).toBe(40 / 50)
        const early = yield* bookFiguresAt(flow, at("09:00:30"), baseline)
        expect(early).not.toHaveProperty("baselineVolume")
        expect((yield* readBookFigures(early)).rvol).toBeUndefined()
      })
  )

  it.effect(
    "have the footprint chart's VWAP line, to the rupiah, at every minute's cursor of a day",
    () =>
      Effect.gen(function* () {
        const start = Date.parse("2026-11-06T08:58:00+07:00")
        const seeded = seededDay(979, BBCA, start, 330)
        const answer: RecordedCandles = { code: BBCA, ...seeded }
        // The line is cumulative: the column of the cursor's minute holds it.
        const columns = yield* footprintColumns(
          seeded.candles,
          seeded.footprints,
          Infinity
        )
        const wrong: Array<string> = []
        for (const column of columns) {
          const cursor = DateTime.makeUnsafe(column.minute + 30_000)
          const book = (yield* readBookFigures(
            yield* bookFiguresAt(answer, cursor)
          )).vwap
          const line = column.vwap?.mean
          if (book === undefined || line === undefined)
            wrong.push(`${column.minute}: book ${book}, line ${line}`)
          else if (Math.round(book) !== Math.round(line))
            wrong.push(`${column.minute}: book ${book}, line ${line}`)
        }
        expect(columns).toHaveLength(330)
        expect(wrong).toEqual([])
      })
  )
})

describe("a recorded day's volume baseline of one code", () => {
  const DAY_MS = 86_400_000
  // 50 calendar days from 2026-09-01; the day shown is the 46th, so 45 come
  // before it.
  const dates = Array.from({ length: 50 }, (_, index) =>
    WibDate.make(
      new Date(Date.UTC(2026, 8, 1) + index * DAY_MS).toISOString().slice(0, 10)
    )
  )
  const shown = dates[45]!
  // The days before it, newest first.
  const before = dates.slice(0, 45).reverse()

  // A day's candles of BBCA: `lots` at 09:00, and 2 at 09:05.
  const traded = (date: WibDate, lots: number): RecordedCandles => ({
    code: BBCA,
    candles: [
      { ...candle("09:00"), minute: wib(date, "09:00"), volume: lots },
      { ...candle("09:05"), minute: wib(date, "09:05"), volume: 2 },
    ],
  })
  const wib = (date: WibDate, time: string) =>
    DateTime.makeUnsafe(`${date}T${time}:00+07:00`)

  // Answers each day from `answers` and records what was asked.
  const fromDays = (answers: Map<WibDate, Option.Option<RecordedCandles>>) => {
    const asked: Array<WibDate> = []
    return {
      asked,
      candles: (date: WibDate) =>
        Effect.sync(() => {
          asked.push(date)
          return answers.get(date) ?? Option.none()
        }),
    }
  }

  it.effect(
    "averages the newest 20 days it traded on before the day, past unkept and untraded days",
    () =>
      Effect.gen(function* () {
        // Newest first, k = 0, 1, …: every 4th from k = 1 unkept, from k = 2
        // untraded, the rest traded k + 1 lots at 09:00. The 20 newest traded
        // are k = 0, 3, 4, 7, 8, …, 36, 39, whose k sum to 390.
        const answers = new Map<WibDate, Option.Option<RecordedCandles>>()
        before.forEach((date, k) => {
          if (k % 4 === 1) return
          answers.set(
            date,
            Option.some(
              k % 4 === 2 ? { code: BBCA, candles: [] } : traded(date, k + 1)
            )
          )
        })
        // The day itself and later ones never count.
        for (const date of dates.slice(45))
          answers.set(date, Option.some(traded(date, 1_000_000)))
        const days = fromDays(answers)
        const baseline = yield* earlierBaseline({
          day: shown,
          code: BBCA,
          recorded: [...dates].reverse(),
          candles: days.candles,
        })
        expect(baseline?.days).toBe(20)
        expect(yield* baselineVolumeAt(baseline!, 9 * 60)).toBe((390 + 20) / 20)
        expect(yield* baselineVolumeAt(baseline!, 9 * 60 + 5)).toBe(
          (390 + 20 + 40) / 20
        )
        expect(days.asked.every((date) => date < shown)).toBe(true)
      })
  )

  it.effect("stops asking once it holds 20 traded days", () =>
    Effect.gen(function* () {
      const days = fromDays(
        new Map(before.map((date) => [date, Option.some(traded(date, 3))]))
      )
      const baseline = yield* earlierBaseline({
        day: shown,
        code: BBCA,
        recorded: before,
        candles: days.candles,
      })
      expect(baseline?.days).toBe(20)
      expect(new Set(days.asked)).toEqual(new Set(before.slice(0, 20)))
    })
  )

  it.effect(
    "asks no day past its 20th traded one, so an older day's failure never fails it",
    () =>
      Effect.gen(function* () {
        // Newest first: the newest unkept, the next 20 traded, the 22nd's
        // request fails.
        const asked: Array<WibDate> = []
        const baseline = yield* earlierBaseline({
          day: shown,
          code: BBCA,
          recorded: before,
          candles: (date: WibDate) =>
            Effect.suspend(() => {
              asked.push(date)
              const k = before.indexOf(date)
              if (k === 21) return Effect.fail("refused" as const)
              return Effect.succeed(
                k === 0 ? Option.none() : Option.some(traded(date, 3))
              )
            }),
        })
        expect(baseline?.days).toBe(20)
        expect(asked).not.toContain(before[21])
      })
  )

  it.effect(
    "is none with fewer than 5 traded days among the 40 recorded days before it",
    () =>
      Effect.gen(function* () {
        // 4 traded days in the newest 40, and a fifth past them.
        const answers = new Map(
          [0, 10, 20, 39, 40].map((k) => [
            before[k]!,
            Option.some(traded(before[k]!, 5)),
          ])
        )
        const days = fromDays(answers)
        expect(
          yield* earlierBaseline({
            day: shown,
            code: BBCA,
            recorded: before,
            candles: days.candles,
          })
        ).toBeUndefined()
        expect(days.asked).not.toContain(before[40])
      })
  )
})
