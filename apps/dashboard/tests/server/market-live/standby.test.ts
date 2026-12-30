// Seam (a) of spec apinrdw/kumora#138, for issue apinrdw/kumora#1222: Ajaib's
// live trades stand by for Stockbit's. Both feeds' trades go in, time moves
// only by TestClock, and the test reads what a viewer holds.
import { assert, describe, it } from "@effect/vitest"
import { TradeNumber, WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"

import { ajaibTrades } from "@/server/market-live/ajaib"
import { makeStandby } from "@/server/market-live/standby"

import { ajaibTrade, stockbitTrade, tradingDay } from "./day-harness"
import { memorySql } from "./sql"

const at = (time: string) =>
  TestClock.setTime(Date.parse(`2026-11-09T${time}+07:00`))

const wibNow = Effect.map(DateTime.now, (now) =>
  new Date(DateTime.toEpochMillis(now) + 7 * 3_600_000)
    .toISOString()
    .slice(11, 19)
)

type Day = Effect.Success<ReturnType<typeof tradingDay>>

// Trades `numbers` of UNTR now, one lot each at 1,000, from one feed.
const fromAjaib = Effect.fnUntraced(function* (
  day: Day,
  ...numbers: ReadonlyArray<number>
) {
  const time = yield* wibNow
  yield* day.ajaibTrades(
    numbers.map((number) =>
      ajaibTrade({ number, time, price: 1_000, lots: 1, side: "buy" })
    )
  )
})
const fromStockbit = Effect.fnUntraced(function* (
  day: Day,
  ...numbers: ReadonlyArray<number>
) {
  const time = `${yield* wibNow}.000`
  yield* day.trades(
    numbers.map((number) =>
      stockbitTrade({ number, time, price: 1_000, lots: 1, side: "buy" })
    )
  )
})

// What a page that opens now holds: its tape's numbers, the lots its candles
// count, and whether it reads BACKUP.
const opened = Effect.fnUntraced(function* (day: Day) {
  const page = yield* day.viewer("UNTR")
  const [snapshot] = yield* page.received
  yield* day.left(page)
  if (snapshot?._tag !== "Snapshot") return yield* Effect.die("No snapshot")
  return {
    tape: snapshot.tape.map((trade) => Number(trade.tradeNumber)),
    lots: snapshot.candles.reduce((sum, candle) => sum + candle.volume, 0),
    backup: snapshot.conditions.backup ?? false,
  }
})

describe("Ajaib's trades while Stockbit sends", () => {
  it.effect("are held out of the tape and the candles, however long", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const day = yield* tradingDay()
      // Stockbit skips every even number, a second ahead of Ajaib.
      for (let number = 1; number <= 21; number += 2) {
        yield* fromStockbit(day, number)
        yield* TestClock.adjust("1 second")
        yield* fromAjaib(day, number, number + 1)
        yield* TestClock.adjust("1 second")
      }
      const odd = Array.from({ length: 11 }, (_, i) => 2 * i + 1)
      assert.deepStrictEqual(yield* opened(day), {
        tape: odd,
        lots: 11,
        backup: false,
      })
    })
  )

  it.effect(
    "give a later Stockbit copy their feed, and its side when it names none",
    () =>
      Effect.gen(function* () {
        yield* at("09:10:00")
        const day = yield* tradingDay()
        yield* fromAjaib(day, 1)
        yield* TestClock.adjust("1 second")
        yield* day.trades([
          stockbitTrade({
            number: 1,
            time: "09:10:00.400",
            price: 1_000,
            lots: 1,
          }),
        ])
        const page = yield* day.viewer("UNTR")
        const [snapshot] = yield* page.received
        assert.deepStrictEqual(
          snapshot!.tape.map(({ side, feeds }) => ({ side, feeds })),
          [{ side: "buy", feeds: ["Stockbit", "Ajaib"] }]
        )
      })
  )

  it.effect("a late copy of an older trade doesn't put Ajaib in use", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const day = yield* tradingDay()
      yield* fromStockbit(day, 10)
      yield* TestClock.adjust("1 second")
      yield* fromAjaib(day, 9, 10)
      yield* TestClock.adjust("1 minute")
      assert.deepStrictEqual(yield* opened(day), {
        tape: [10],
        lots: 1,
        backup: false,
      })
    })
  )
})

describe("Ajaib's trades once Stockbit's stop", () => {
  it.effect("enter after 5 s, then without a wait, and read BACKUP", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const day = yield* tradingDay()
      const page = yield* day.viewer("UNTR")
      yield* fromStockbit(day, 1)
      yield* TestClock.adjust("1 second")
      yield* fromAjaib(day, 1, 2)
      yield* TestClock.adjust("2 seconds")
      yield* fromAjaib(day, 3)
      yield* TestClock.adjust("2999 millis")
      assert.deepStrictEqual(yield* opened(day), {
        tape: [1],
        lots: 1,
        backup: false,
      })
      yield* TestClock.adjust("1 millis")
      assert.deepStrictEqual(yield* opened(day), {
        tape: [1, 2, 3],
        lots: 3,
        backup: true,
      })
      yield* fromAjaib(day, 4)
      assert.deepStrictEqual((yield* opened(day)).tape, [1, 2, 3, 4])
      // The page that was open hears it too, with no frame to prompt it.
      yield* TestClock.adjust("250 millis")
      const deltas = (yield* page.received).slice(1)
      assert.isTrue(deltas.some((delta) => delta.conditions?.backup === true))
      assert.deepStrictEqual(
        [
          ...new Set(
            deltas.flatMap((delta) =>
              delta.tape.map((trade) => Number(trade.tradeNumber))
            )
          ),
        ],
        [1, 2, 3, 4]
      )
    })
  )

  it.effect(
    "enter though Stockbit's other frames keep it live: only its trades count",
    () =>
      Effect.gen(function* () {
        yield* at("09:10:00")
        const day = yield* tradingDay()
        yield* fromStockbit(day, 1)
        yield* fromAjaib(day, 2)
        for (let second = 0; second < 5; second++) {
          yield* day.frames([new Uint8Array()])
          yield* TestClock.adjust("1 second")
        }
        assert.deepStrictEqual(yield* opened(day), {
          tape: [1, 2],
          lots: 2,
          backup: true,
        })
      })
  )

  it.effect(
    "stand by again at Stockbit's next trade; those already in stay",
    () =>
      Effect.gen(function* () {
        yield* at("09:10:00")
        const day = yield* tradingDay()
        yield* fromAjaib(day, 1, 2)
        yield* TestClock.adjust("5 seconds")
        yield* fromStockbit(day, 4)
        yield* fromAjaib(day, 3, 4)
        yield* TestClock.adjust("1 minute")
        assert.deepStrictEqual(yield* opened(day), {
          tape: [1, 2, 4],
          lots: 3,
          backup: false,
        })
      })
  )

  it.effect("leave out one Stockbit skipped while it was sending", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const day = yield* tradingDay()
      yield* fromStockbit(day, 1, 3)
      yield* fromAjaib(day, 2)
      yield* TestClock.adjust("10 seconds")
      yield* fromStockbit(day, 4)
      yield* fromAjaib(day, 5)
      yield* TestClock.adjust("5 seconds")
      assert.deepStrictEqual((yield* opened(day)).tape, [1, 3, 4, 5])
    })
  )

  it.effect("read no BACKUP once the market shut", () =>
    Effect.gen(function* () {
      yield* at("16:14:50")
      const day = yield* tradingDay()
      yield* fromAjaib(day, 1)
      yield* TestClock.adjust("5 seconds")
      assert.isTrue((yield* opened(day)).backup)
      yield* at("16:40:00")
      assert.deepStrictEqual(yield* opened(day), {
        tape: [1],
        lots: 1,
        backup: false,
      })
    })
  )

  it.effect("wait 5 s again after the object restarted", () =>
    Effect.gen(function* () {
      yield* at("09:10:00")
      const sql = memorySql()
      const first = yield* tradingDay(sql)
      yield* fromAjaib(first, 1)
      yield* TestClock.adjust("2 minutes")
      yield* first.evicted
      const day = yield* tradingDay(sql)
      yield* fromAjaib(day, 2)
      assert.deepStrictEqual((yield* opened(day)).tape, [1])
      yield* TestClock.adjust("5 seconds")
      assert.deepStrictEqual((yield* opened(day)).tape, [1, 2])
    })
  )
})

it.effect("the standby holds the newest 40,000 trades", () =>
  Effect.gen(function* () {
    const standby = yield* makeStandby
    const [trade] = yield* ajaibTrades(WibDate.make("2026-11-09"), [
      ajaibTrade({
        number: 1,
        time: "09:10:00",
        price: 1_000,
        lots: 1,
        side: "buy",
      }),
    ])
    for (let number = 1; number <= 40_002; number++)
      yield* standby.hold({
        ...trade!,
        tradeNumber: TradeNumber.make(String(number)),
      })
    const entering = yield* standby.takeOver
    assert.strictEqual(entering.length, 40_000)
    assert.strictEqual(entering[0]?.tradeNumber, "3")
  })
)
