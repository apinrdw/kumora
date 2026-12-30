// Seam (1) of spec apinrdw/kumora#437, "A History walk day becomes a recorded
// day": a walked day's seal builds its candles, footprints and sweeps from its
// tape. Its object, restarted the next day, answers their GETs as a day the
// relay recorded the same trades on does.
import { assert, describe, it } from "@effect/vitest"
import {
  StockCode,
  type RecordedResource,
  type TradeFields,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import type { Sql } from "@/server/market-live/day-store"
import { TRADE_CHUNK } from "@/server/market-live/tape-chunks"

import { stockbitTrade, tradingDay } from "./day-harness"
import { memorySql } from "./sql"

const wib = (date: string, time: string) =>
  DateTime.makeUnsafe(`${date}T${time}+07:00`)
const at = (date: string, time: string) =>
  TestClock.setTime(DateTime.toEpochMillis(wib(date, time)))
const onDay = (time: string) => at("2026-11-09", time)
const nextDay = at("2026-11-10", "10:00:00")

interface Trade {
  readonly number: number
  readonly time: string
  readonly code: string
  readonly price: number
  readonly lots: number
  readonly side: "buy" | "sell"
  readonly board: "RG" | "TN"
}

const trade = (
  number: number,
  time: string,
  code: string,
  price: number,
  lots: number,
  side: "buy" | "sell",
  board: "RG" | "TN" = "RG"
): Trade => ({ number, time, code, price, lots, side, board })

// UNTR and BBCA trading over three minutes: the opening auction's match,
// which has no side and no sweep, a negotiated trade, and 7, timed a second
// before 6, across the minute.
const TRADES: ReadonlyArray<Trade> = [
  trade(1, "08:58:00.000", "UNTR", 23300, 40, "buy"),
  trade(2, "09:00:10.100", "UNTR", 23300, 2, "buy"),
  trade(3, "09:00:10.200", "BBCA", 8000, 7, "sell"),
  trade(4, "09:00:10.500", "UNTR", 23325, 3, "buy"),
  trade(5, "09:00:11.000", "UNTR", 23300, 5, "sell", "TN"),
  trade(6, "09:01:00.000", "UNTR", 23325, 4, "buy"),
  trade(7, "09:00:59.000", "UNTR", 23300, 1, "sell"),
  trade(8, "09:01:20.300", "BBCA", 8025, 2, "buy"),
]

// `trades`, `size` or fewer at a time.
const pagesOf = (trades: ReadonlyArray<Trade>, size: number) =>
  Array.from({ length: Math.ceil(trades.length / size) }, (_, page) =>
    trades.slice(page * size, (page + 1) * size)
  )

// The day the relay recorded `trades` on, sealed.
const relayDay = (sql: Sql, trades: ReadonlyArray<Trade>) =>
  Effect.gen(function* () {
    yield* onDay("10:01:59.500")
    const day = yield* tradingDay(sql)
    for (const page of pagesOf(trades, 1_000))
      yield* day.trades(page.map(stockbitTrade))
    yield* onDay("17:00:00")
    yield* day.alarm
    yield* day.evicted
  })

// The day the relay missed, `trades` walked in the evening, its seal due.
const walkedDay = (sql: Sql, trades: ReadonlyArray<Trade>) =>
  Effect.gen(function* () {
    yield* onDay("19:00:00")
    const day = yield* tradingDay(sql)
    // A walk goes newest first, so its trades come out of time order.
    for (const page of pagesOf(trades, 5_000).toReversed())
      yield* day.brokerCodes(
        "Stockbit",
        page.map(({ number, time, code, price, lots, side, board }) => [
          number,
          "AK D YP D",
          {
            time: wib("2026-11-09", time),
            code: StockCode.make(code),
            price,
            lots,
            side,
            board,
          } satisfies TradeFields,
        ]),
        trades.length
      )
    return day
  })

const resourcesOf = (
  codes: ReadonlyArray<string>
): ReadonlyArray<RecordedResource> =>
  codes
    .map((code) => StockCode.make(code))
    .flatMap((code) => [
      { _tag: "Sweeps" as const, code },
      { _tag: "Candles" as const, code },
    ])

// The next day's answers of a restarted object on `sql`, for `codes`.
const answersOf = (sql: Sql, codes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* nextDay
    const day = yield* tradingDay(sql)
    const answers = yield* Effect.forEach(resourcesOf(codes), (resource) =>
      Effect.flatMap(day.recorded(resource), (response) =>
        Effect.promise(() => response.text())
      )
    )
    yield* day.evicted
    return answers
  })

// The answers for `codes` of the day the relay recorded `trades` on.
const relayAnswers = (
  trades: ReadonlyArray<Trade>,
  codes: ReadonlyArray<string>
) =>
  Effect.gen(function* () {
    const sql = memorySql()
    yield* relayDay(sql, trades)
    return yield* answersOf(sql, codes)
  })

// The whole market's trades in its busiest minute, about what a busy day
// peaks at (CODING_STANDARDS.md, "Bounded memory on a Worker").
const BUSIEST_MINUTE = 30_000

describe("a walked day's candles and order flow, built at its seal", () => {
  it.effect("answer every candles and sweeps GET as a relay day's do", () =>
    Effect.gen(function* () {
      const codes = ["UNTR", "BBCA"]
      const expected = yield* relayAnswers(TRADES, codes)
      assert.include(expected[0]!, '["sell","')
      assert.include(expected[1]!, '"cells":[{')

      const sql = memorySql()
      const day = yield* walkedDay(sql, TRADES)
      yield* day.alarm
      yield* day.evicted
      assert.deepStrictEqual(yield* answersOf(sql, codes), expected)
    })
  )

  it.effect("are whole after a build that died halfway and its retry", () =>
    Effect.gen(function* () {
      const codes = ["UNTR", "BBCA"]
      const expected = yield* relayAnswers(TRADES, codes)

      const sql = memorySql()
      let left = Infinity
      const day = yield* walkedDay(
        {
          ...sql,
          exec: (query, ...bindings) =>
            query.includes("INTO footprints") && left-- <= 0
              ? Effect.runSync(Effect.fail(new Error("Storage down")))
              : sql.exec(query, ...bindings),
        },
        TRADES
      )
      // The second minute's rows never land.
      left = 1
      yield* day.alarm
      assert.lengthOf(
        sql.exec("SELECT DISTINCT minute FROM footprints"),
        1,
        "the first minute's rows alone"
      )

      left = Infinity
      yield* onDay("19:01:00")
      yield* day.alarm
      yield* day.evicted
      assert.deepStrictEqual(yield* answersOf(sql, codes), expected)
    })
  )

  it.effect(
    "are built of a busiest minute of 30,000 trades, reading that minute's trade chunks alone",
    () =>
      Effect.gen(function* () {
        // 30,000 regular-board trades over 600 codes in one minute, then a
        // quieter one.
        const trades = [
          ["10:00", BUSIEST_MINUTE, 1],
          ["10:01", 15_000, BUSIEST_MINUTE + 1],
        ] as const
        const busy = trades.flatMap(([minute, count, first]) =>
          Array.from({ length: count }, (_, n) =>
            trade(
              first + n,
              `${minute}:${String(Math.floor((n * 60) / count)).padStart(2, "0")}.000`,
              `C${String(n % 600).padStart(3, "0")}`,
              1_000 + (n % 7) * 5,
              1 + (n % 9),
              n % 3 === 0 ? "sell" : "buy"
            )
          )
        )
        const sampled = ["C000", "C599"]
        const expected = yield* relayAnswers(busy, sampled)

        const sql = memorySql()
        // The most trade chunks one read of a span of the tape took since the
        // last minute's rows landed, and before any minute's.
        let read = 0
        let most = 0
        const day = yield* walkedDay(
          {
            ...sql,
            exec: (query, ...bindings) => {
              const rows = sql.exec(query, ...bindings)
              if (query.includes("FROM trade_chunks WHERE chunk BETWEEN"))
                read = Math.max(read, rows.length)
              if (query.includes("INTO footprints")) {
                most = Math.max(most, read)
                read = 0
              }
              return rows
            },
          },
          busy
        )
        read = 0
        yield* day.alarm
        yield* day.evicted
        // The minute's chunks and the one at its edge, of the day's 45.
        assert.strictEqual(most, BUSIEST_MINUTE / TRADE_CHUNK + 1)
        assert.deepStrictEqual(yield* answersOf(sql, sampled), expected)
      }),
    30_000
  )
})
