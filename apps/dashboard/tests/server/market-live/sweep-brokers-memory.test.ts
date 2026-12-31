// The sweep brokers answer's bound (CODING_STANDARDS.md, "Bounded memory on
// a Worker") at the busiest code Production recorded: PRDL on 2026-07-16 had
// 69,968 whole sweeps, 18 MB of JSON. Decoded whole it outgrew the 128 MB
// isolate, so the day's move to R2 was reset each time it was tried.
import { gunzipSync, gzipSync } from "node:zlib"

import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCode,
  StockCode,
  TradeNumber,
  WibDate,
  decodeRecordedSweepBrokers,
  encodeSweepBrokersText,
} from "@workspace/relay"
import type { WorkerEnv } from "@workspace/server"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { answerKey } from "@/server/market-live/cold-bucket"
import { moveStep, type DayToMove } from "@/server/market-live/cold-days"
import type { Sql } from "@/server/market-live/day-store"

import { retainedBytes } from "../../support/retained-heap.ts"
import {
  codesBeforeSweepBrokers,
  env,
  stockbitTrade,
  tradingDay,
} from "./day-harness"
import { memoryDayBucket } from "./memory-day-bucket"
import { memorySql } from "./sql"

const DAY = WibDate.make("2026-11-09")
const CODE = StockCode.make("UNTR")
const MINUTES = 330
const SWEEPS_A_MINUTE = 212
const MIB = 1024 * 1024

const at = (time: string) =>
  TestClock.setTime(
    DateTime.toEpochMillis(DateTime.makeUnsafe(`2026-11-09T${time}+07:00`))
  )

// One minute's row as the table stores it: each sweep a piece of one trade.
const minuteText = (minute: number, time: number) =>
  encodeSweepBrokersText(
    Array.from({ length: SWEEPS_A_MINUTE }, (_, index) => {
      const firstTrade = TradeNumber.make(
        String(minute * SWEEPS_A_MINUTE + index + 1)
      )
      return {
        firstTrade,
        pieces: [
          {
            side: "buy" as const,
            firstTrade,
            time: DateTime.makeUnsafe(time + index),
            first: 100,
            last: 100,
            lots: 5,
            value: 50_000,
            trades: 1,
            aggressor: [
              { code: BrokerCode.make("AK"), investorType: "F", lots: 5 },
            ],
            other: [
              { code: BrokerCode.make("BK"), investorType: "D", lots: 5 },
            ],
          },
        ],
      }
    })
  )

// A sealed day with every code in, its UNTR rows replaced by the busiest
// code's.
const busiestCode = Effect.gen(function* () {
  yield* at("09:01:10")
  const sql = memorySql()
  const day = yield* tradingDay(sql)
  yield* day.trades([
    stockbitTrade({ number: 1, time: "09:00:10", price: 100, lots: 3 }),
  ])
  yield* at("17:00:00")
  yield* day.alarm
  yield* at("17:30:00")
  yield* day.brokerCodes("Ajaib", [[1, "AK F CC D"]], 1)
  // Builds the rows, so the next GET reads the ones stored below.
  yield* day.recordedSweepBrokers(CODE)
  sql.exec("DELETE FROM sweep_brokers")
  const open = DateTime.toEpochMillis(
    DateTime.makeUnsafe("2026-11-09T09:00:00+07:00")
  )
  for (let minute = 0; minute < MINUTES; minute++) {
    const time = open + minute * 60_000
    sql.exec(
      "INSERT INTO sweep_brokers (code, minute, sweeps) VALUES (?, ?, ?)",
      CODE,
      time,
      new Uint8Array(gzipSync(yield* minuteText(minute, time)))
    )
  }
  return day
})

describe("the busiest code's sweep brokers", () => {
  it.effect(
    "are answered a minute at a time, and read as one answer",
    () =>
      Effect.gen(function* () {
        const day = yield* busiestCode
        const response = yield* day.recorded({
          _tag: "SweepBrokers",
          code: CODE,
        })
        const reader = response.body!.getReader()
        const decoder = new TextDecoder()
        let text = ""
        let largest = 0
        for (;;) {
          const { done, value } = yield* Effect.promise(() => reader.read())
          if (done) break
          largest = Math.max(largest, value.byteLength)
          text += decoder.decode(value, { stream: true })
        }
        assert.isAbove(text.length, 6 * MIB)
        assert.isBelow(largest, (3 * text.length) / MINUTES)
        const answer = yield* decodeRecordedSweepBrokers(text)
        assert.strictEqual(answer.code, CODE)
        assert.isTrue(answer.complete)
        assert.deepStrictEqual(
          answer.sweeps.map((sweep) => Number(sweep.firstTrade)),
          Array.from({ length: MINUTES * SWEEPS_A_MINUTE }, (_, k) => k + 1)
        )
      }),
    { timeout: 60_000 }
  )
})

// More codes than a move's step reads at once.
const HEAVY_CODES = Array.from({ length: 24 }, (_, index) => `H${100 + index}`)

// A sealed day of `minutes` market minutes, each of `tradesAMinute` trades,
// with every code in, its sweep brokers still to build, on `sql`.
const heavyUnbuiltDay = Effect.fnUntraced(function* (
  sql: Sql,
  minutes: number,
  tradesAMinute: number
) {
  yield* at(`09:0${minutes}:10`)
  const sealed = yield* tradingDay(sql)
  for (let minute = 0; minute < minutes; minute++) {
    const trades = Array.from({ length: tradesAMinute }, (_, index) =>
      stockbitTrade({
        number: minute * tradesAMinute + index + 1,
        time: `09:0${minute}:${String(1 + Math.floor(index / 1000)).padStart(2, "0")}.000`,
        code: HEAVY_CODES[index % HEAVY_CODES.length]!,
        price: 100,
        lots: 3,
        side: "buy",
      })
    )
    yield* sealed.trades(trades)
  }
  yield* at("17:00:00")
  yield* sealed.alarm
  yield* at("17:30:00")
  const count = minutes * tradesAMinute
  const BATCH = 2_000
  for (let from = 0; from < count; from += BATCH)
    yield* sealed.brokerCodes(
      "Ajaib",
      Array.from(
        { length: BATCH },
        (_, index) => [from + index + 1, "AK F BK D"] as const
      ),
      count
    )
  yield* sealed.evicted
  yield* codesBeforeSweepBrokers(sql)
})

describe("the move to R2", () => {
  // apinrdw/kumora#1466: each of the eight answers a step writes at once built
  // the whole day itself, and eight market minutes outgrew the isolate.
  it.effect(
    "holds at most one market minute while it builds a heavy day's sweep brokers",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* heavyUnbuiltDay(sql, 3, 12_000)
        const days = memoryDayBucket()
        let base = 0
        let held = 0
        const day = yield* tradingDay(
          {
            ...sql,
            exec: (query, ...bindings) => {
              // One build is about to write a minute: what any other build
              // underway read is still held.
              if (
                bindings[0] === "sweep-brokers-built" &&
                bindings.length === 2
              )
                held = Math.max(held, retainedBytes() - base)
              return sql.exec(query, ...bindings)
            },
          },
          [],
          undefined,
          { bucket: Effect.succeed(days.bucket), markCold: Effect.void }
        )
        base = retainedBytes()
        assert.isTrue(yield* day.movedToR2)
        assert.isAbove(held, 0)
        assert.isBelow(held, 12 * MIB, `${(held / MIB).toFixed(1)} MiB held`)
      }),
    { timeout: 60_000 }
  )

  // apinrdw/kumora#1485: a whole day's build ran past the 30 s of CPU of one
  // alarm, and each alarm stopped there counted as a failed try.
  it.effect(
    "builds a heavy day's sweep brokers over several alarms, none a failed try",
    () =>
      Effect.gen(function* () {
        const heavyMinutes = 5
        const sql = memorySql()
        yield* heavyUnbuiltDay(sql, heavyMinutes, 26_000)
        const days = memoryDayBucket()
        // Each try of the move: its count of tries in a row, and what the
        // build stored in it.
        const tries: Array<{ count: unknown; built: Array<unknown> }> = []
        const opened = tradingDay(
          {
            ...sql,
            exec: (query, ...bindings) => {
              const [key, value] = bindings
              if (key === "move-tries" && value !== undefined)
                tries.push({ count: value, built: [] })
              if (key === "sweep-brokers-built" && value !== undefined)
                tries.at(-1)?.built.push(value)
              return sql.exec(query, ...bindings)
            },
          },
          [],
          undefined,
          { bucket: Effect.succeed(days.bucket), markCold: Effect.void }
        )

        // A GET between two alarms finishes the build and answers whole.
        yield* TestClock.setTime(
          DateTime.toEpochMillis(
            DateTime.makeUnsafe("2026-11-24T00:00:00+07:00")
          )
        )
        const asked = yield* opened
        assert.isTrue(yield* asked.move)
        yield* asked.alarm
        assert.deepStrictEqual(
          tries.map(({ built }) => built.length),
          [4]
        )
        const { answer } = yield* asked.recordedSweepBrokers(HEAVY_CODES[0]!)
        assert.lengthOf(answer.sweeps, heavyMinutes * 26)
        yield* asked.evicted
        yield* codesBeforeSweepBrokers(sql)
        tries.length = 0

        const day = yield* opened
        assert.isTrue(yield* day.movedToR2)
        assert.deepStrictEqual(
          [...new Set(tries.map(({ count }) => count))],
          ["1"]
        )
        // The last minute, and the mark that the build ended.
        assert.deepStrictEqual(
          tries.map(({ built }) => built.length).filter((built) => built > 0),
          [4, 2]
        )
        const built = tries.flatMap((one) => one.built)
        assert.strictEqual(new Set(built).size, heavyMinutes + 1)
      }),
    { timeout: 60_000 }
  )

  it.effect(
    "gzips an answer as it streams, never holding it whole",
    () =>
      Effect.gen(function* () {
        const PIECES = 64
        const piece = new TextEncoder().encode("x".repeat(MIB))
        const days = memoryDayBucket()
        const base = retainedBytes()
        let held = 0
        let sent = 0
        const nothing = {
          recorded: Effect.succeed(false),
          codes: Effect.succeed([]),
        }
        const unread = Effect.die("This step does not read it")
        const day: DayToMove = {
          answer: () =>
            Effect.sync(() => {
              sent = 0
              return new Response(
                new ReadableStream<Uint8Array<ArrayBuffer>>({
                  pull: (controller) => {
                    if (sent === PIECES) {
                      held = Math.max(held, retainedBytes() - base)
                      return controller.close()
                    }
                    sent += 1
                    controller.enqueue(piece.slice())
                  },
                })
              )
            }),
          buildSweepBrokers: () => Effect.succeed(true),
          status: unread,
          dayValues: unread,
          dayVolumes: unread,
          bookEvents: nothing,
          orderFlowEvents: nothing,
          codes: Effect.succeed([]),
          tape: {
            below: () => unread,
            codes: () => unread,
            complete: unread,
          },
          books: { codes: Effect.succeed([]), chunksOf: () => unread },
          orderQueues: { levels: () => unread, snapshotsOf: () => unread },
        }
        const step: Effect.Effect<unknown, unknown, WorkerEnv> = moveStep(
          DAY,
          { bucket: days.bucket, markCold: Effect.void },
          day,
          { _tag: "Answers" },
          false
        )
        yield* step.pipe(Effect.provide(env))
        const key = yield* answerKey(DAY, { _tag: "Codes" })
        assert.strictEqual(
          gunzipSync(days.objects.get(key!)!).byteLength,
          PIECES * MIB
        )
        assert.isBelow(held, 16 * MIB, `${(held / MIB).toFixed(1)} MiB held`)
      }),
    { timeout: 60_000 }
  )
})
