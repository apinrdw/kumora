// When a sealed day moves to R2 (spec apinrdw/kumora#556, "Hot and cold
// days" and "The move"): once its walk is done, or once it leaves the
// 10-trading-day window, from midnight after it and outside Streaming hours;
// and what the emptied day answers a broker codes batch and status GET.
import { gunzipSync } from "node:zlib"

import { assert, describe, it } from "@effect/vitest"
import {
  OrderNumber,
  StockCode,
  WibDate,
  decodeDayStrip,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { answerKey, dayKeys } from "@/server/market-live/cold-bucket"
import { moveMayRun } from "@/server/market-live/cold-window"
import { makeDayIndex } from "@/server/market-live/day-index"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db"
import {
  codesBeforeSweepBrokers,
  stockbitTrade,
  tradingDay,
} from "./day-harness"
import { memoryDayBucket } from "./memory-day-bucket"
import { memorySql } from "./sql"

const DAY = WibDate.make("2026-11-09")

const instant = (wall: string) => DateTime.makeUnsafe(`${wall}+07:00`)
const at = (wall: string) =>
  TestClock.setTime(DateTime.toEpochMillis(instant(wall)))

// A relay day of trades 1 and 2, sealed at 17:00, its row in a day index
// that already lists `recorded`, moving to a bucket in memory; its builds
// write to a broker totals DB. `bucketReads` counts each time the day reads
// its bucket.
const sealedDay = Effect.fnUntraced(function* (
  recorded: ReadonlyArray<WibDate> = [],
  trades = [
    stockbitTrade({ number: 1, time: "09:00:10.100", price: 23300, lots: 3 }),
    stockbitTrade({ number: 2, time: "09:00:20.000", price: 23325, lots: 5 }),
  ]
) {
  yield* at("2026-11-09T09:01:10")
  const index = yield* makeDayIndex(memorySql())
  for (const day of recorded)
    yield* index.record({ day, trades: 1, gap: false })
  const strip = Effect.flatMap(
    Effect.flatMap(index.strip, (response) =>
      Effect.promise(() => response.text())
    ),
    decodeDayStrip
  )
  const days = memoryDayBucket()
  const bucketReads = { count: 0 }
  const day = yield* tradingDay(memorySql(), [], memoryBrokerTotalsDb().layer, {
    bucket: Effect.sync(() => {
      bucketReads.count += 1
      return days.bucket
    }),
    markCold: index.markCold(DAY),
    listed: (date) =>
      Effect.map(strip, (listed) =>
        listed.days.some((row) => row.day === date)
      ),
  })
  yield* day.trades(trades)
  yield* at("2026-11-09T17:00:00")
  yield* day.alarm
  yield* index.record({ day: DAY, trades: 2, gap: false })
  const cold = Effect.map(
    strip,
    (listed) => listed.days.find((row) => row.day === DAY)?.cold === true
  )
  return { day, days, cold, bucketReads }
})

// The alarm run while its earliest wake is due.
const dueAlarms = Effect.fnUntraced(function* (
  day: Effect.Success<ReturnType<typeof sealedDay>>["day"]
) {
  for (let run = 0; run < 20 && !(yield* day.emptied); run++) {
    const due = day.alarms.at(-1)
    if (due === undefined || DateTime.isGreaterThan(due, yield* DateTime.now))
      return
    yield* day.alarm
  }
})

const statusOf = Effect.fnUntraced(function* (
  day: Effect.Success<ReturnType<typeof sealedDay>>["day"],
  search = ""
) {
  const response = yield* day.status(search)
  assert.strictEqual(response.status, 200)
  return JSON.parse(yield* Effect.promise(() => response.text()))
})

describe("a sealed day's move to R2", () => {
  it.effect(
    "starts once its codes are complete and its broker totals built, at midnight after it",
    () =>
      Effect.gen(function* () {
        const { day, cold } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F BK D"],
            [2, "YP D KZ F"],
          ],
          2
        )
        // The completing batch arms the build; the build arms the move.
        yield* day.alarm
        assert.deepStrictEqual(
          day.alarms.at(-1),
          instant("2026-11-10T00:00:00")
        )
        assert.isFalse(yield* day.emptied)

        yield* at("2026-11-10T00:00:00")
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
        assert.isTrue(yield* cold)
      })
  )

  // Spec apinrdw/kumora#627: the walks for order numbers run after the tape
  // walk completes the day, while its move waits for midnight.
  it.effect(
    "takes order numbers after its walk completes until its move starts at midnight, then none",
    () =>
      Effect.gen(function* () {
        const trades = [3, 4, 5].map((lots, index) =>
          stockbitTrade({
            number: index + 1,
            time: `09:00:10.${100 + index}`,
            price: 23300,
            lots,
            side: "sell",
          })
        )
        const { day, cold } = yield* sealedDay([], trades)
        yield* at("2026-11-09T17:30:00")
        const codes = "KZ D AK D"
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, codes],
            [2, codes],
            [3, codes],
          ],
          3
        )
        // The build sets the move for midnight.
        yield* day.alarm
        assert.deepStrictEqual(
          day.alarms.at(-1),
          instant("2026-11-10T00:00:00")
        )

        yield* at("2026-11-09T18:00:00")
        yield* day.brokerCodes("Ajaib", [
          [1, codes, null, [900, 1001]],
          [2, codes, null, [900, 1002]],
        ])
        yield* day.brokerCodes("Stockbit", [[3, codes, null, [901, 1003]]])
        const counts = { ajaib: 2, stockbit: 1, differences: 0, corrected: 0 }
        assert.deepStrictEqual((yield* statusOf(day)).orderNumbers, counts)
        const { answer } = yield* day.recordedSweepBrokers("UNTR")
        assert.deepStrictEqual(
          answer.sweeps.flatMap((sweep) =>
            sweep.pieces.map((piece) => piece.orders)
          ),
          [
            {
              count: 3,
              first: OrderNumber.make(1001),
              last: OrderNumber.make(1003),
              biggestPassiveLots: 7,
            },
          ]
        )

        // The move's first step copies the answers: a batch after it
        // writes nothing.
        yield* at("2026-11-10T00:00:00")
        yield* day.alarm
        assert.isFalse(yield* day.emptied)
        yield* day.brokerCodes("Stockbit", [[3, codes, null, [901, 1009]]])
        assert.deepStrictEqual((yield* statusOf(day)).orderNumbers, counts)
        assert.strictEqual(
          (yield* day.recordedSweepBrokers("UNTR")).answer.takesCodes,
          false
        )

        const held = yield* day.orderNumbers()
        assert.deepStrictEqual(
          (yield* Effect.promise(() => held.json())).rows,
          [
            [1, 900, 1001, "A"],
            [2, 900, 1002, "A"],
            [3, 901, 1003, "S"],
          ]
        )

        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
        assert.isTrue(yield* cold)
        assert.deepStrictEqual((yield* statusOf(day)).orderNumbers, counts)
        // The cold archive keeps no order numbers.
        const moved = yield* day.orderNumbers()
        assert.strictEqual(moved.status, 404)
        assert.strictEqual(
          moved.headers.get("Cache-Control"),
          "private, no-store"
        )
        assert.strictEqual(
          (yield* Effect.promise(() => moved.json())).error,
          "NotAvailable"
        )
      })
  )

  it.effect(
    "waits past midnight for the rebuild of a batch that corrected the day before its move started",
    () =>
      Effect.gen(function* () {
        const { day, days } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F BK D"],
            [2, "YP D KZ F"],
          ],
          2
        )
        yield* day.alarm
        yield* at("2026-11-09T23:58:00")
        yield* day.brokerCodes("Ajaib", [[1, "CC D BK D"]])

        yield* at("2026-11-10T00:00:00")
        yield* day.alarm
        assert.isFalse(yield* day.emptied)
        assert.deepStrictEqual(
          day.alarms.at(-1),
          instant("2026-11-10T00:03:00")
        )
        // Complete and past midnight, it still takes codes, and says so.
        const before = (yield* day.recordedSweepBrokers("UNTR")).answer
        assert.isTrue(before.complete)
        assert.strictEqual(before.takesCodes, true)
        yield* at("2026-11-10T00:03:00")
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
        // The answer the move stored, cached for good.
        const key = yield* answerKey(DAY, {
          _tag: "SweepBrokers",
          code: StockCode.make("UNTR"),
        })
        assert.isDefined(key)
        const stored = days.objects.get(key)
        assert.isDefined(stored)
        const after = JSON.parse(new TextDecoder().decode(gunzipSync(stored)))
        assert.strictEqual(after.takesCodes, false)
      })
  )

  it.effect(
    "with no cold storage, says in its sweep brokers answer that it takes codes until ten trading days came after it",
    () =>
      Effect.gen(function* () {
        yield* at("2026-11-09T09:01:10")
        const day = yield* tradingDay(
          memorySql(),
          [],
          memoryBrokerTotalsDb().layer
        )
        yield* at("2026-11-09T17:00:00")
        yield* day.alarm
        const takesCodes = Effect.map(
          day.recordedSweepBrokers("UNTR"),
          ({ answer }) => answer.takesCodes
        )
        yield* at("2026-11-23T16:59:59")
        assert.strictEqual(yield* takesCodes, true)
        yield* at("2026-11-23T17:00:00")
        assert.strictEqual(yield* takesCodes, false)
      })
  )

  it.effect(
    "of an incomplete day waits until ten trading days came after it",
    () =>
      Effect.gen(function* () {
        const { day } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes("Ajaib", [[1, "AK F BK D"]], 2)
        yield* day.alarm
        // 2026-11-23 is the tenth trading day after; it counts from its seal.
        yield* at("2026-11-23T16:59:59")
        assert.isFalse(yield* day.move)
        yield* at("2026-11-23T17:00:00")
        assert.isTrue(yield* day.move)
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
      })
  )

  it.effect(
    "waits for Streaming hours to end and its own minute after, a step at a time",
    () =>
      Effect.gen(function* () {
        const { day } = yield* sealedDay()
        yield* at("2026-11-24T09:00:00")
        assert.isTrue(yield* day.move)
        yield* day.alarm
        assert.deepStrictEqual(
          day.alarms.at(-1),
          instant("2026-11-24T16:41:00")
        )
        assert.isFalse(yield* day.emptied)
        yield* at("2026-11-24T16:41:00")
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
      })
  )

  // apinrdw/kumora#1466: 15 to 19 days whose moves failed all tried again in
  // the same seconds, each time Streaming hours ended.
  it.effect("waits for a minute no other day of its two months has", () =>
    Effect.gen(function* () {
      const now = instant("2026-11-24T09:00:00")
      const first = DateTime.makeUnsafe("2026-09-25")
      const starts = yield* Effect.forEach(
        Array.from({ length: 60 }, (_, days) =>
          WibDate.make(DateTime.formatIsoDate(DateTime.add(first, { days })))
        ),
        (date) => moveMayRun(date, now)
      )
      const minutes = new Set(starts.map(DateTime.toEpochMillis))
      assert.strictEqual(minutes.size, starts.length)
      const ended = DateTime.toEpochMillis(instant("2026-11-24T16:35:00"))
      assert.strictEqual(Math.min(...minutes), ended)
      assert.strictEqual(Math.max(...minutes), ended + 59 * 60_000)
      // Outside Streaming hours a step runs at once.
      const evening = instant("2026-11-24T19:00:00")
      assert.deepStrictEqual(yield* moveMayRun(DAY, evening), evening)
    })
  )

  it.effect(
    "waits twice as long after each failure in a row, 6 hours at most and across Streaming hours, then moves",
    () =>
      Effect.gen(function* () {
        const { day, days } = yield* sealedDay()
        const codes = (yield* answerKey(DAY, { _tag: "Codes" }))!
        const gaps = (yield* answerKey(DAY, { _tag: "Gaps" }))!
        days.refused.add(codes).add(gaps)
        yield* at("2026-11-24T00:00:00")
        assert.isTrue(yield* day.move)
        const waits: Array<number> = []
        for (let run = 0; run < 12; run++) {
          yield* day.alarm
          const due = day.alarms.at(-1)!
          waits.push(
            (DateTime.toEpochMillis(due) -
              DateTime.toEpochMillis(yield* DateTime.now)) /
              60_000
          )
          yield* TestClock.setTime(DateTime.toEpochMillis(due))
        }
        // The tenth try, at 08:31, fails; the next is due at 14:31, waits for
        // the day's minute after Streaming hours, 16:41, fails there and waits 6
        // hours.
        assert.deepStrictEqual(
          waits,
          [1, 2, 4, 8, 16, 32, 64, 128, 256, 360, 130, 360]
        )
        days.refused.clear()
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
      })
  )

  it.effect("puts each object once over a move that never fails", () =>
    Effect.gen(function* () {
      const { day, days } = yield* sealedDay()
      yield* at("2026-11-24T00:00:00")
      assert.isTrue(yield* day.move)
      yield* dueAlarms(day)
      assert.isTrue(yield* day.emptied)
      assert.isNotEmpty(days.puts)
      assert.strictEqual(new Set(days.puts).size, days.puts.length)
    })
  )

  // apinrdw/kumora#1087: a retried step rewrote every object its failed try
  // had written, about 5 puts a key in Production.
  it.effect(
    "puts each object once over a move whose steps R2 refused partway and that were tried again",
    () =>
      Effect.gen(function* () {
        const { day, days } = yield* sealedDay()
        const gaps = (yield* answerKey(DAY, { _tag: "Gaps" }))!
        const { bookEvents, tapeIndex, tapeSegment } = yield* dayKeys(DAY)
        days.refused.add(bookEvents)
        days.refused.add(tapeIndex)
        yield* at("2026-11-24T00:00:00")
        assert.isTrue(yield* day.move)

        // The day's answers step stops at its book events, after its gaps.
        yield* dueAlarms(day)
        assert.isFalse(yield* day.emptied)
        assert.deepStrictEqual(days.puts, [gaps])

        days.refused.delete(bookEvents)
        yield* at("2026-11-24T00:01:00")
        // The answers step lands; the tape's stops at its index, after its
        // segments.
        yield* dueAlarms(day)
        assert.isFalse(yield* day.emptied)
        assert.isTrue(days.objects.has(tapeSegment("1")))
        assert.isFalse(days.objects.has(tapeIndex))

        days.refused.delete(tapeIndex)
        yield* at("2026-11-24T00:02:00")
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
        assert.isTrue(days.objects.has(tapeIndex))
        assert.deepStrictEqual(
          days.puts.filter((key, index) => days.puts.indexOf(key) !== index),
          []
        )
      })
  )

  // A step that outgrows the isolate resets it, so nothing after the step
  // runs: Production's July days were tried again at once, around the clock.
  it.effect(
    "waits after a step that reset the object, twice as long after the next, and no longer after one that landed",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const days = memoryDayBucket()
        const r2 = { resets: true }
        // The object started on its stored day, its bucket never answering
        // while `resets`.
        const start = tradingDay(sql, [], memoryBrokerTotalsDb().layer, {
          bucket: Effect.suspend(() =>
            r2.resets ? Effect.never : Effect.succeed(days.bucket)
          ),
          markCold: Effect.void,
        })
        // The alarm run until it stops at the bucket, then the object gone.
        const resetRun = Effect.gen(function* () {
          const day = yield* start
          yield* Effect.forkChild(day.alarm)
          yield* TestClock.withLive(Effect.sleep("20 millis"))
          yield* day.evicted
        })
        yield* at("2026-11-09T09:01:10")
        const live = yield* start
        yield* live.trades([
          stockbitTrade({ number: 1, time: "09:00:10", price: 100, lots: 3 }),
        ])
        yield* at("2026-11-09T17:00:00")
        yield* live.alarm
        yield* at("2026-11-24T00:00:00")
        assert.isTrue(yield* live.move)
        yield* live.evicted

        yield* resetRun
        yield* at("2026-11-24T00:00:30")
        // Cloudflare runs the failed alarm again: nothing is due yet.
        const early = yield* start
        yield* early.alarm
        assert.deepStrictEqual(
          early.alarms.at(-1),
          instant("2026-11-24T00:01:00")
        )
        yield* early.evicted

        yield* at("2026-11-24T00:01:00")
        yield* resetRun
        const again = yield* start
        yield* again.alarm
        assert.deepStrictEqual(
          again.alarms.at(-1),
          instant("2026-11-24T00:03:00")
        )

        r2.resets = false
        yield* at("2026-11-24T00:03:00")
        yield* again.alarm
        assert.deepStrictEqual(
          again.alarms.at(-1),
          instant("2026-11-24T00:03:00")
        )
        yield* dueAlarms(again)
        assert.isTrue(yield* again.emptied)
      })
  )

  it.effect(
    "of a day out of the window, once emptied, takes a batch writing nothing and answers its final status, its missing ranges past `after`",
    () =>
      Effect.gen(function* () {
        const { day, days } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes("Ajaib", [[2, "YP D KZ F"]], 3)
        const hot = yield* statusOf(day)
        assert.isFalse(hot.complete)
        assert.deepStrictEqual(hot.missing, [
          ["1", "1"],
          ["3", "3"],
        ])
        assert.isTrue(yield* day.movedToR2)

        yield* day.brokerCodes("Ajaib", [[1, "AK F BK D"]])
        assert.deepStrictEqual(yield* statusOf(day), hot)
        assert.deepStrictEqual((yield* statusOf(day, "after=1")).missing, [
          ["3", "3"],
        ])
        assert.deepStrictEqual((yield* statusOf(day, "after=2")).missing, [
          ["3", "3"],
        ])
        assert.deepStrictEqual((yield* statusOf(day, "after=3")).missing, [])
        assert.strictEqual((yield* day.status("after=x")).status, 400)
        assert.isTrue(days.objects.has("days/2026-11-09/status.json"))
      })
  )

  it.effect(
    "once emptied, answers a status stored at protocol 4 as this protocol's, with no order numbers",
    () =>
      Effect.gen(function* () {
        const { day, days } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes("Ajaib", [[2, "YP D KZ F"]], 3)
        const hot = yield* statusOf(day)
        assert.isTrue(yield* day.movedToR2)
        const { orderNumbers: _, ...older } = hot
        days.objects.set(
          "days/2026-11-09/status.json",
          new TextEncoder().encode(JSON.stringify({ ...older, version: 4 }))
        )
        assert.deepStrictEqual(yield* statusOf(day), {
          ...hot,
          orderNumbers: { ajaib: 0, stockbit: 0, differences: 0, corrected: 0 },
        })
      })
  )

  it.effect(
    "of a complete day, once emptied, answers its status complete",
    () =>
      Effect.gen(function* () {
        const { day } = yield* sealedDay()
        yield* at("2026-11-09T17:30:00")
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F BK D"],
            [2, "YP D KZ F"],
          ],
          2
        )
        // Its build.
        yield* day.alarm
        assert.isTrue(yield* day.movedToR2)
        const status = yield* statusOf(day)
        assert.isTrue(status.complete)
        assert.deepStrictEqual(status.missing, [])
      })
  )

  // Decision in trading-day-object.ts: callbacks read WorkerEnv per request.
  it.effect(
    "reads its bucket afresh for each step, and for each answer once emptied",
    () =>
      Effect.gen(function* () {
        const { day, bucketReads } = yield* sealedDay()
        yield* at("2026-11-24T17:00:00")
        assert.isTrue(yield* day.move)
        yield* dueAlarms(day)
        assert.isTrue(yield* day.emptied)
        // Answers, Tape, Books and Finish.
        assert.strictEqual(bucketReads.count, 4)
        yield* statusOf(day)
        yield* statusOf(day)
        assert.strictEqual(bucketReads.count, 6)
      })
  )

  it.effect(
    "is asked of the day leaving the window when today's day seals",
    () =>
      Effect.gen(function* () {
        const { day } = yield* sealedDay([WibDate.make("2026-10-26")])
        assert.deepStrictEqual(day.asked, [WibDate.make("2026-10-26")])
      })
  )

  // A date the index doesn't list was never recorded: asking it would make
  // an empty object for it.
  it.effect(
    "is not asked of a day leaving the window that the index doesn't list",
    () =>
      Effect.gen(function* () {
        const { day } = yield* sealedDay()
        assert.deepStrictEqual(day.asked, [])
      })
  )
})

// Decision in sweep-brokers.ts: callers that find a day unbuilt share one
// build. A day whose last trades came after its codes leaves the build to
// its move, whose step reads several codes' sweep brokers at once.
describe("the move of a day whose sweep brokers are still to build", () => {
  const MINUTES = 30
  const CODES = Array.from({ length: 12 }, (_, index) => `C${100 + index}`)
  const time = (minute: number) =>
    `09:${String(minute).padStart(2, "0")}:10.000`

  it.effect(
    "builds each minute once, whichever codes' answers wait for it",
    () =>
      Effect.gen(function* () {
        yield* at("2026-11-09T09:31:10")
        const sql = memorySql()
        const sealed = yield* tradingDay(sql)
        const trades = Array.from({ length: MINUTES }, (_, minute) =>
          CODES.map((code, index) =>
            stockbitTrade({
              number: minute * CODES.length + index + 1,
              time: time(minute),
              code,
              price: 100,
              lots: 3,
              side: "buy",
            })
          )
        ).flat()
        yield* sealed.trades(trades)
        yield* at("2026-11-09T17:00:00")
        yield* sealed.alarm
        yield* at("2026-11-09T17:30:00")
        yield* sealed.brokerCodes(
          "Ajaib",
          trades.map(({ tradeNumber }) => [tradeNumber, "AK F BK D"] as const),
          trades.length
        )
        yield* sealed.evicted
        yield* codesBeforeSweepBrokers(sql)

        const days = memoryDayBucket()
        const reached: Array<string> = []
        const day = yield* tradingDay(
          {
            ...sql,
            exec: (query, ...bindings) => {
              if (bindings[0] === "sweep-brokers-built" && bindings.length > 1)
                reached.push(String(bindings[1]))
              return sql.exec(query, ...bindings)
            },
          },
          [],
          undefined,
          { bucket: Effect.succeed(days.bucket), markCold: Effect.void }
        )
        assert.isTrue(yield* day.movedToR2)
        // Each minute's progress, then the mark that the build ended.
        assert.lengthOf(reached, MINUTES + 1)
        assert.strictEqual(new Set(reached).size, reached.length)
      })
  )
})
