// Spec apinrdw/kumora#437, "Dashboard: TradingDay" (The build, When it
// runs): a complete sealed day's broker totals and candles, built on the
// trading day's alarm into the memory broker totals DB and read back by
// range.
import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCode,
  decodeBrokerCodesStatus,
  StockCode,
  WibDate,
  type RunningTrade,
  type TradeFields,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"
import { expectTypeOf } from "vitest"

import type { BrokerCodesStore } from "@/server/market-live/broker-codes"
import type { Sql } from "@/server/market-live/day-store"
import { BROKER_TOTALS_VERSION } from "@/server/broker-totals/version"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db"
import { readBrokerTotals } from "../broker-totals/two-step-read"
import { stockbitTrade, tradingDay, withLines } from "./day-harness"
import { memorySql } from "./sql"

const DAY = WibDate.make("2026-11-09")
const UNTR = StockCode.make("UNTR")
const BBCA = StockCode.make("BBCA")
const wib = (time: string) => DateTime.makeUnsafe(`${DAY}T${time}+07:00`)
const at = (time: string) =>
  TestClock.setTime(DateTime.toEpochMillis(wib(time)))

// The tape: an opening auction match, regular trades of UNTR and BBCA, and
// UNTR on the negotiated (4) and cash (5) boards. Trade 7 is a tape hole.
const TAPE = [
  stockbitTrade({ number: 1, time: "08:58:00.000", price: 23_000, lots: 10 }),
  stockbitTrade({
    number: 2,
    time: "09:00:10.000",
    price: 23_300,
    lots: 3,
    side: "buy",
  }),
  stockbitTrade({
    number: 3,
    time: "09:00:10.500",
    code: "BBCA",
    price: 8_000,
    lots: 7,
    side: "sell",
  }),
  stockbitTrade({
    number: 4,
    time: "09:00:20.000",
    price: 23_500,
    lots: 100,
    board: "NG",
  }),
  stockbitTrade({
    number: 5,
    time: "09:00:30.000",
    price: 23_200,
    lots: 50,
    side: "buy",
    board: "TN",
  }),
  stockbitTrade({
    number: 6,
    time: "09:00:40.000",
    price: 23_400,
    lots: 2,
    side: "sell",
  }),
]

// The walk's fields of the tape hole.
const WALKED: TradeFields = {
  time: wib("09:00:35.000"),
  code: UNTR,
  price: 23_100,
  lots: 4,
  board: "RG",
  side: "buy",
}

// Each trade's codes, buyer then seller.
const CODES = [
  [1, "AK F CC D"],
  [2, "AK D YP D"],
  [3, "PD F KZ D"],
  [4, "AK D CC D"],
  [5, "AK D CC D"],
  [6, "YP D AK F"],
  [7, "AK F YP D", WALKED],
] as const

const untrTotal = (
  broker: string,
  investorType: "D" | "F",
  [buyLots, buyValue, sellLots, sellValue]: readonly [
    number,
    number,
    number,
    number,
  ],
  [buyFreq, sellFreq]: readonly [number, number]
) => ({
  day: DAY,
  broker: BrokerCode.make(broker),
  investorType,
  buyLots,
  buyValue,
  sellLots,
  sellValue,
  buyFreq,
  sellFreq,
})

// UNTR's regular board and auction match: trades 1, 2, 6 and the walked 7.
const UNTR_BUILT = {
  builtDays: [
    {
      day: DAY,
      buildVersion: BROKER_TOTALS_VERSION,
      builtAt: "2026-11-09T10:30:00.000Z",
      missingTrades: 0,
    },
  ],
  candles: [
    {
      day: DAY,
      open: 23_000,
      high: 23_400,
      low: 23_000,
      close: 23_100,
      volume: 19,
      value: 43_910_000,
      trades: 4,
    },
  ],
  totals: [
    untrTotal("AK", "D", [3, 6_990_000, 0, 0], [1, 0]),
    untrTotal("AK", "F", [14, 32_240_000, 2, 4_680_000], [2, 1]),
    untrTotal("CC", "D", [0, 0, 10, 23_000_000], [0, 1]),
    untrTotal("YP", "D", [2, 4_680_000, 7, 16_230_000], [1, 2]),
  ],
}

const read = (db: ReturnType<typeof memoryBrokerTotalsDb>, code: StockCode) =>
  readBrokerTotals(code, DAY, DAY).pipe(Effect.provide(db.layer))

const NOTHING = { builtDays: [], candles: [], totals: [] }

// The tape recorded by 09:01:10 and sealed at 17:00.
const sealedDay = Effect.fnUntraced(function* (
  db: ReturnType<typeof memoryBrokerTotalsDb>,
  sql = memorySql()
) {
  yield* at("09:01:10")
  const day = yield* tradingDay(sql, [], db.layer)
  yield* day.trades(TAPE)
  yield* at("17:00:00")
  yield* day.alarm
  return day
})

describe("a complete sealed day's broker totals", () => {
  it.effect(
    "build on the alarm the completing batch arms, auction matches and walk-filled trades counted, NG and TN left out",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", CODES.slice(0, 6), 7)
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)

        const armed = day.alarms.length
        yield* day.brokerCodes("Stockbit", CODES.slice(6))
        assert.deepStrictEqual(day.alarms.slice(armed), [wib("17:30:00")])
        // The batch's answer came before any build.
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)

        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
        assert.deepStrictEqual(yield* read(db, BBCA), {
          builtDays: UNTR_BUILT.builtDays,
          candles: [
            {
              day: DAY,
              open: 8_000,
              high: 8_000,
              low: 8_000,
              close: 8_000,
              volume: 7,
              value: 5_600_000,
              trades: 1,
            },
          ],
          totals: [
            {
              day: DAY,
              broker: BrokerCode.make("KZ"),
              investorType: "D",
              buyLots: 0,
              buyValue: 0,
              sellLots: 7,
              sellValue: 5_600_000,
              buyFreq: 0,
              sellFreq: 1,
            },
            {
              day: DAY,
              broker: BrokerCode.make("PD"),
              investorType: "F",
              buyLots: 7,
              buyValue: 5_600_000,
              sellLots: 0,
              sellValue: 0,
              buyFreq: 1,
              sellFreq: 0,
            },
          ],
        })
      })
  )

  it.effect(
    "of a day complete before 17:00 build only after its seal, its batch arming no build",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        yield* at("09:01:10")
        const day = yield* tradingDay(memorySql(), [], db.layer)
        yield* day.trades(TAPE)
        yield* at("16:00:00")
        yield* day.brokerCodes("Ajaib", CODES, 7)
        assert.isFalse(
          day.alarms.some((alarm) =>
            DateTime.isLessThan(alarm, wib("17:00:00"))
          )
        )
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)

        yield* at("17:30:00")
        yield* day.alarmsDue()
        assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
      })
  )

  it.effect("of a day with no relay tape build at its seal", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      yield* at("17:30:00")
      const day = yield* tradingDay(memorySql(), [], db.layer)
      yield* day.brokerCodes(
        "Stockbit",
        [
          [1, "AK F CC D", WALKED],
          [2, "YP D AK F", { ...WALKED, side: "sell" }],
        ],
        2
      )
      yield* day.alarmsDue()
      assert.deepStrictEqual(yield* read(db, UNTR), {
        builtDays: UNTR_BUILT.builtDays,
        candles: [
          {
            day: DAY,
            open: 23_100,
            high: 23_100,
            low: 23_100,
            close: 23_100,
            volume: 8,
            value: 18_480_000,
            trades: 2,
          },
        ],
        totals: [
          untrTotal("AK", "F", [4, 9_240_000, 4, 9_240_000], [1, 1]),
          untrTotal("CC", "D", [0, 0, 4, 9_240_000], [0, 1]),
          untrTotal("YP", "D", [4, 9_240_000, 0, 0], [1, 0]),
        ],
      })
    })
  )

  it.effect(
    "of a day with no relay tape walked complete before 17:00 build at its 17:00 seal, restarted between",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const sql = memorySql()
        yield* at("12:00:00")
        const day = yield* tradingDay(sql, [], db.layer)
        yield* at("16:40:00")
        yield* day.brokerCodes(
          "Stockbit",
          [
            [1, "AK F CC D", WALKED],
            [2, "YP D AK F", { ...WALKED, side: "sell" }],
          ],
          2
        )
        const restarted = yield* tradingDay(sql, [], db.layer)
        yield* at("17:00:00")
        yield* restarted.alarmsDue()
        assert.deepStrictEqual((yield* read(db, UNTR)).builtDays, [
          {
            ...UNTR_BUILT.builtDays[0],
            builtAt: "2026-11-09T10:00:00.000Z",
            missingTrades: 0,
          },
        ])
      })
  )

  it.effect(
    "of a day with no relay tape and a walk row Ajaib cut to 0 lots seal and build, the 0-lot row held",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        yield* at("17:30:00")
        const day = yield* tradingDay(memorySql(), [], db.layer)
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F CC D", WALKED],
            [2, "YP D AK F", { ...WALKED, lots: 0, board: "NG" }],
          ],
          2
        )
        yield* day.alarmsDue()
        assert.deepStrictEqual(yield* read(db, UNTR), {
          builtDays: UNTR_BUILT.builtDays,
          candles: [
            {
              day: DAY,
              open: 23_100,
              high: 23_100,
              low: 23_100,
              close: 23_100,
              volume: 4,
              value: 9_240_000,
              trades: 1,
            },
          ],
          totals: [
            untrTotal("AK", "F", [4, 9_240_000, 0, 0], [1, 0]),
            untrTotal("CC", "D", [0, 0, 4, 9_240_000], [0, 1]),
          ],
        })
      })
  )

  it.effect(
    "count a self-cross once on each side, NG and TN trades in neither",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        yield* at("17:30:00")
        const day = yield* tradingDay(memorySql(), [], db.layer)
        yield* day.brokerCodes(
          "Stockbit",
          [
            [1, "AK F CC D", WALKED],
            [2, "AK D AK D", WALKED],
            [3, "AK F CC D", { ...WALKED, board: "NG" }],
            [4, "CC D AK F", { ...WALKED, board: "TN" }],
          ],
          4
        )
        yield* day.alarmsDue()
        assert.deepStrictEqual((yield* read(db, UNTR)).totals, [
          untrTotal("AK", "D", [4, 9_240_000, 4, 9_240_000], [1, 1]),
          untrTotal("AK", "F", [4, 9_240_000, 0, 0], [1, 0]),
          untrTotal("CC", "D", [0, 0, 4, 9_240_000], [0, 1]),
        ])
      })
  )

  it.effect("build after the object restarts before its alarm", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      const sql = memorySql()
      const sealed = yield* sealedDay(db, sql)
      yield* at("17:30:00")
      yield* sealed.brokerCodes("Ajaib", CODES, 7)
      yield* sealed.evicted

      const restarted = yield* tradingDay(sql, [], db.layer)
      yield* restarted.alarm
      assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
    })
  )

  it.effect("log the build's rows, D1 writes and time", () =>
    withLines("Broker totals built", (lines) =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", CODES, 7)
        yield* day.alarm
        assert.lengthOf(lines, 1)
        assert.strictEqual(lines[0]!.brokerTotalsRows, 6)
        assert.strictEqual(lines[0]!.brokerCandleRows, 2)
        assert.isAbove(Number(lines[0]!.brokerTotalsRowsWritten), 8)
        assert.isNumber(lines[0]!.brokerTotalsMillis)
      })
    )
  )
})

// UNTR as rebuilt once trade 2's buyer is corrected from AK to KZ.
const UNTR_CORRECTED = [
  untrTotal("AK", "F", [14, 32_240_000, 2, 4_680_000], [2, 1]),
  untrTotal("CC", "D", [0, 0, 10, 23_000_000], [0, 1]),
  untrTotal("KZ", "D", [3, 6_990_000, 0, 0], [1, 0]),
  untrTotal("YP", "D", [2, 4_680_000, 7, 16_230_000], [1, 2]),
]

// A sealed day built at 17:30.
const builtDay = Effect.fnUntraced(function* (
  db: ReturnType<typeof memoryBrokerTotalsDb>,
  sql = memorySql()
) {
  const day = yield* sealedDay(db, sql)
  yield* at("17:30:00")
  yield* day.brokerCodes("Ajaib", CODES, 7)
  yield* day.alarm
  return day
})

// `sql`, counting the scans of a whole day's chunks that `scan` in
// broker-codes.ts runs.
const scanCounted = (sql: Sql) => {
  const seen = { scans: 0 }
  const watched: Sql = {
    ...sql,
    exec: (query, ...bindings) => {
      if (/FROM broker_code_chunks WHERE chunk > /.test(query)) seen.scans++
      return sql.exec(query, ...bindings)
    },
  }
  return { seen, watched }
}

describe("a day whose trade count comes last", () => {
  it.effect(
    "builds from the batch that brings it, no batch before it scanning the day",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const { seen, watched } = scanCounted(memorySql())
        const day = yield* sealedDay(db, watched)
        yield* at("17:30:00")
        seen.scans = 0
        const armed = day.alarms.length
        yield* day.brokerCodes("Ajaib", CODES.slice(0, 4))
        yield* day.brokerCodes("Ajaib", CODES.slice(4))
        assert.strictEqual(seen.scans, 0)
        assert.deepStrictEqual(day.alarms.slice(armed), [])

        yield* day.brokerCodes("Ajaib", [], 7)
        assert.isAbove(seen.scans, 0)
        assert.deepStrictEqual(day.alarms.slice(armed), [wib("17:30:00")])
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
      })
  )

  it.effect(
    "with no relay tape seals and builds from the batch that brings it, no batch before it scanning the day",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const { seen, watched } = scanCounted(memorySql())
        yield* at("17:30:00")
        const day = yield* tradingDay(watched, [], db.layer)
        yield* day.brokerCodes("Stockbit", [[1, "AK F CC D", WALKED]])
        yield* day.brokerCodes("Stockbit", [[2, "YP D AK F", WALKED]])
        assert.strictEqual(seen.scans, 0)
        assert.deepStrictEqual(day.alarms, [])

        yield* day.brokerCodes("Stockbit", [], 2)
        assert.deepStrictEqual(day.alarms, [wib("17:30:00")])
        yield* day.alarmsDue()
        assert.deepStrictEqual(
          (yield* read(db, UNTR)).builtDays,
          UNTR_BUILT.builtDays
        )
      })
  )
})

describe("a built day's correction", () => {
  it.effect(
    "rebuilds the day once, 5 quiet minutes after the last of a burst, its old figures read until then",
    () =>
      withLines("Broker totals built", (lines) =>
        Effect.gen(function* () {
          const db = memoryBrokerTotalsDb()
          const day = yield* builtDay(db)
          yield* at("18:00:00")
          yield* day.brokerCodes("Ajaib", [[2, "PD D YP D"]])
          assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
          yield* at("18:04:00")
          yield* day.alarm
          yield* day.brokerCodes("Ajaib", [[2, "KZ D YP D"]])
          yield* at("18:05:00")
          yield* day.alarm
          assert.deepStrictEqual(day.alarms.at(-1), wib("18:09:00"))
          yield* at("18:08:59")
          yield* day.alarm
          assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)

          yield* at("18:09:00")
          yield* day.alarm
          assert.deepStrictEqual(yield* read(db, UNTR), {
            ...UNTR_BUILT,
            builtDays: [
              {
                day: DAY,
                buildVersion: BROKER_TOTALS_VERSION,
                builtAt: "2026-11-09T11:09:00.000Z",
                missingTrades: 0,
              },
            ],
            totals: UNTR_CORRECTED,
          })
          yield* at("18:30:00")
          yield* day.alarm
          assert.lengthOf(lines, 2)
        })
      )
  )

  it.effect("rebuilds after the object restarts while the day is stale", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      const sql = memorySql()
      const day = yield* builtDay(db, sql)
      yield* at("18:00:00")
      yield* day.brokerCodes("Ajaib", [[2, "KZ D YP D"]])
      yield* day.evicted

      yield* at("18:01:00")
      const restarted = yield* tradingDay(sql, [], db.layer)
      yield* restarted.alarm
      assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
      yield* at("18:06:00")
      yield* restarted.alarm
      assert.deepStrictEqual((yield* read(db, UNTR)).totals, UNTR_CORRECTED)
    })
  )

  it.effect(
    "rebuilds once at the deadline the correction set, however often the object starts before it",
    () =>
      withLines("Broker totals built", (lines) =>
        Effect.gen(function* () {
          const db = memoryBrokerTotalsDb()
          const sql = memorySql()
          const day = yield* builtDay(db, sql)
          yield* at("18:00:00")
          yield* day.brokerCodes("Ajaib", [[2, "KZ D YP D"]])
          yield* day.evicted

          for (const time of ["18:02:00", "18:03:30", "18:04:59"]) {
            yield* at(time)
            const restarted = yield* tradingDay(sql, [], db.layer)
            assert.deepStrictEqual(restarted.alarms, [wib("18:05:00")])
            yield* restarted.alarm
            yield* restarted.evicted
          }
          assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)

          // The alarm rings on an evicted object: it starts, then fires.
          yield* at("18:05:00")
          const woken = yield* tradingDay(sql, [], db.layer)
          yield* woken.alarm
          assert.deepStrictEqual((yield* read(db, UNTR)).totals, UNTR_CORRECTED)
          yield* at("18:30:00")
          yield* woken.alarm
          assert.lengthOf(lines, 2)
        })
      )
  )

  it.effect(
    "is not a batch that changes only order numbers: the day stays built, no rebuild set",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* builtDay(db)
        yield* at("18:00:00")
        yield* day.brokerCodes("Ajaib", [[2, "AK D YP D", null, [101, 202]]])
        yield* day.brokerCodes("Ajaib", [[2, "AK D YP D", null, [101, 203]]])
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), UNTR_BUILT)
      })
  )

  it.effect(
    "that fills a trade's fields alone rebuilds the day, a gap while its codes-only trade waited",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* builtDay(db)
        yield* at("18:00:00")
        yield* day.brokerCodes("Stockbit", [[8, "AK F CC D"]], 8)
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)

        yield* at("18:10:00")
        yield* day.brokerCodes("Stockbit", [
          [
            8,
            "AK F CC D",
            {
              time: wib("09:00:50.000"),
              code: UNTR,
              price: 23_000,
              lots: 1,
              board: "RG",
              side: "buy",
            },
          ],
        ])
        yield* at("18:15:00")
        yield* day.alarm
        const rebuilt = yield* read(db, UNTR)
        assert.deepStrictEqual(rebuilt.candles, [
          {
            day: DAY,
            open: 23_000,
            high: 23_400,
            low: 23_000,
            close: 23_000,
            volume: 20,
            value: 46_210_000,
            trades: 5,
          },
        ])
        assert.deepStrictEqual(rebuilt.totals, [
          untrTotal("AK", "D", [3, 6_990_000, 0, 0], [1, 0]),
          untrTotal("AK", "F", [15, 34_540_000, 2, 4_680_000], [3, 1]),
          untrTotal("CC", "D", [0, 0, 11, 25_300_000], [0, 2]),
          untrTotal("YP", "D", [2, 4_680_000, 7, 16_230_000], [1, 2]),
        ])
      })
  )

  it.effect(
    "of a walk day sealed below a higher end holds the trades past it and rebuilds, its tape and candles unchanged",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const sql = memorySql()
        yield* at("17:30:00")
        const day = yield* tradingDay(sql, [], db.layer)
        yield* day.brokerCodes(
          "Ajaib",
          [
            [1, "AK F CC D", WALKED],
            [2, "YP D AK F", { ...WALKED, side: "sell" }],
          ],
          2
        )
        yield* day.alarmsDue()
        assert.strictEqual((yield* read(db, UNTR)).candles[0]?.trades, 2)
        const sealedCandles = yield* day.recordedCandles("UNTR")

        yield* at("18:00:00")
        yield* day.brokerCodes("Stockbit", [
          [3, "YP D AK F", { ...WALKED, price: 23_200 }],
        ])
        yield* day.brokerCodes("Stockbit", [], 3)
        yield* at("18:05:00")
        yield* day.alarm
        const restarted = yield* tradingDay(sql, [], db.layer)
        const status = yield* restarted.status()
        const answer = yield* decodeBrokerCodesStatus(
          yield* Effect.promise(() => status.text())
        )
        assert.deepStrictEqual(answer.missing, [])
        assert.isTrue(answer.complete)
        assert.deepStrictEqual((yield* read(db, UNTR)).candles, [
          {
            day: DAY,
            open: 23_100,
            high: 23_200,
            low: 23_100,
            close: 23_200,
            volume: 12,
            value: 27_760_000,
            trades: 3,
          },
        ])
        assert.deepStrictEqual(
          yield* restarted.recordedCandles("UNTR"),
          sealedCandles
        )
      })
  )
})

describe("a due day", () => {
  it.effect(
    "whose build wake found it unbuildable builds once a batch makes it buildable again",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        yield* at("09:01:10")
        const day = yield* tradingDay(memorySql(), [], db.layer)
        yield* day.trades([TAPE[0]!])
        yield* at("17:00:00")
        yield* day.alarm
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", [[1, "AK F CC D"]], 1)
        // Before its build wake rings, an end raises N past a trade with
        // codes alone.
        yield* day.brokerCodes("Stockbit", [[2, "AK F CC D"]], 2)
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)

        yield* at("17:40:00")
        yield* day.brokerCodes("Stockbit", [[2, "AK F CC D", WALKED]])
        assert.deepStrictEqual(day.alarms.at(-1), wib("17:40:00"))
        yield* day.alarm
        assert.strictEqual((yield* read(db, UNTR)).candles[0]?.trades, 2)
      })
  )
})

describe("a reconcile poke", () => {
  it.effect(
    "rebuilds a day built by an older build version, its trades bought and sold filled",
    () =>
      withLines("Broker totals built", (lines) =>
        Effect.gen(function* () {
          const db = memoryBrokerTotalsDb()
          const sql = memorySql()
          const built = yield* builtDay(db, sql)
          yield* built.evicted
          sql.exec(
            "INSERT OR REPLACE INTO facts VALUES (?, ?)",
            "broker-totals",
            String(BROKER_TOTALS_VERSION - 1)
          )
          // As a build before the trades bought and sold left it: 0 on each side.
          db.database.exec("UPDATE totals SET buy_freq = 0, sell_freq = 0")

          yield* at("18:00:00")
          const day = yield* tradingDay(sql, [], db.layer)
          yield* day.alarm
          assert.lengthOf(lines, 1)
          assert.isTrue(yield* day.reconcile)
          yield* day.alarm
          assert.lengthOf(lines, 2)
          assert.deepStrictEqual((yield* read(db, UNTR)).builtDays, [
            {
              day: DAY,
              buildVersion: BROKER_TOTALS_VERSION,
              builtAt: "2026-11-09T11:00:00.000Z",
              missingTrades: 0,
            },
          ])
          assert.deepStrictEqual(
            (yield* read(db, UNTR)).totals,
            UNTR_BUILT.totals
          )
        })
      )
  )

  it.effect(
    "rebuilds a day its own fact calls built at this version, once the broker totals DB lost it",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const built = yield* builtDay(memoryBrokerTotalsDb(), sql)
        yield* built.evicted

        yield* at("18:00:00")
        const reset = memoryBrokerTotalsDb()
        const day = yield* tradingDay(sql, [], reset.layer)
        assert.isTrue(yield* day.reconcile)
        yield* day.alarm
        assert.deepStrictEqual(yield* read(reset, UNTR), {
          ...UNTR_BUILT,
          builtDays: [
            {
              day: DAY,
              buildVersion: BROKER_TOTALS_VERSION,
              builtAt: "2026-11-09T11:00:00.000Z",
              missingTrades: 0,
            },
          ],
        })
      })
  )

  it.effect("does nothing on an unsealed or an unbuildable day", () =>
    withLines("Broker totals built", (lines) =>
      Effect.gen(function* () {
        const unsealedDb = memoryBrokerTotalsDb()
        yield* at("09:01:10")
        const unsealed = yield* tradingDay(memorySql(), [], unsealedDb.layer)
        yield* unsealed.trades(TAPE)
        yield* at("16:00:00")
        yield* unsealed.brokerCodes("Ajaib", CODES, 7)
        assert.isFalse(yield* unsealed.reconcile)
        yield* unsealed.alarm
        assert.deepStrictEqual(yield* read(unsealedDb, UNTR), NOTHING)

        const unbuildableDb = memoryBrokerTotalsDb()
        const unbuildable = yield* sealedDay(unbuildableDb)
        yield* at("17:30:00")
        yield* unbuildable.brokerCodes("Ajaib", CODES.slice(0, 6), 7)
        assert.isFalse(yield* unbuildable.reconcile)
        yield* unbuildable.alarm
        assert.deepStrictEqual(yield* read(unbuildableDb, UNTR), NOTHING)
        assert.lengthOf(lines, 0)
      })
    )
  )
})

// A day's database whose transactions fail while `failing` is set, and its
// broker totals DB.
const flakyDay = () => {
  const base = memorySql()
  const db = memoryBrokerTotalsDb()
  const flaky = { failing: false }
  const sql: Sql = {
    exec: base.exec,
    transaction: (write) => {
      // The storage API is synchronous and throws; runSync throws the failure.
      if (flaky.failing)
        return Effect.runSync(Effect.fail(new Error("Storage write failed")))
      base.transaction(write)
    },
  }
  const fixture = {
    db,
    sql,
    flaky,
    start: tradingDay(sql, [], db.layer),
  }
  return fixture
}
type FlakyDay = ReturnType<typeof flakyDay>
type Day = Effect.Success<ReturnType<typeof tradingDay>>

const isSealed = (day: Day) =>
  Effect.map(
    day.recordedCandles("UNTR"),
    ({ cacheControl, answer }) =>
      cacheControl !== "no-store" && answer.candles.length > 0
  )

// Whether the day's broker totals were last built at `time`.
const builtAt = (fixture: FlakyDay, time: string) =>
  Effect.map(
    read(fixture.db, UNTR),
    ({ builtDays }) => builtDays[0]?.builtAt === DateTime.formatIso(wib(time))
  )

// Each wake, set for `deadline` by `arrange`, which leaves the object
// evicted, and whether its duty is done.
const WAKE_CASES: ReadonlyArray<{
  readonly wake: string
  readonly deadline: string
  readonly arrange: (fixture: FlakyDay) => Effect.Effect<void, unknown>
  readonly done: (
    fixture: FlakyDay,
    day: Day
  ) => Effect.Effect<boolean, unknown>
}> = [
  {
    wake: "seal",
    deadline: "17:00:00",
    arrange: (fixture) =>
      Effect.gen(function* () {
        yield* at("09:01:10")
        const day = yield* fixture.start
        yield* day.trades(TAPE)
        // Past the minute's flush, so the tape is stored.
        yield* TestClock.adjust("70 seconds")
        yield* day.evicted
      }),
    done: (_, day) => isSealed(day),
  },
  {
    wake: "seal retried",
    deadline: "17:01:00",
    arrange: (fixture) =>
      Effect.gen(function* () {
        yield* at("09:01:10")
        const day = yield* fixture.start
        yield* day.trades(TAPE)
        yield* at("17:00:00")
        fixture.flaky.failing = true
        yield* day.alarm
        fixture.flaky.failing = false
        yield* day.evicted
      }),
    done: (_, day) => isSealed(day),
  },
  {
    wake: "build retried",
    deadline: "17:31:00",
    arrange: (fixture) =>
      Effect.gen(function* () {
        const day = yield* sealedDay(fixture.db, fixture.sql)
        yield* at("17:30:00")
        fixture.db.failBatch = () => true
        yield* day.brokerCodes("Ajaib", CODES, 7)
        yield* day.alarm
        fixture.db.failBatch = undefined
        yield* day.evicted
      }),
    done: (fixture) => builtAt(fixture, "17:31:00"),
  },
  {
    wake: "stale rebuild",
    deadline: "18:05:00",
    arrange: (fixture) =>
      Effect.gen(function* () {
        const day = yield* builtDay(fixture.db, fixture.sql)
        yield* at("18:00:00")
        yield* day.brokerCodes("Ajaib", [[2, "KZ D YP D"]])
        yield* day.evicted
      }),
    done: (fixture) => builtAt(fixture, "18:05:00"),
  },
]

describe("every kind of wake", () => {
  it.effect.each(WAKE_CASES)(
    "survives a restart at its original deadline: $wake",
    ({ wake, deadline, arrange, done }) =>
      Effect.gen(function* () {
        const fixture = flakyDay()
        yield* arrange(fixture)

        yield* TestClock.setTime(DateTime.toEpochMillis(wib(deadline)) - 30_000)
        const early = yield* fixture.start
        assert.deepStrictEqual(early.alarms, [wib(deadline)], wake)
        yield* early.alarm
        assert.isFalse(yield* done(fixture, early), wake)
        yield* early.evicted

        yield* at(deadline)
        const woken = yield* fixture.start
        yield* woken.alarm
        assert.isTrue(yield* done(fixture, woken), wake)
      })
  )
})

describe("a failed broker totals build", () => {
  it.effect("retries a minute later and then succeeds", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      const day = yield* sealedDay(db)
      yield* at("17:30:00")
      db.failBatch = () => true
      yield* day.brokerCodes("Ajaib", CODES, 7)
      yield* day.alarm
      db.failBatch = undefined
      assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)
      assert.deepStrictEqual(day.alarms.at(-1), wib("17:31:00"))

      yield* at("17:31:00")
      yield* day.alarm
      assert.deepStrictEqual(yield* read(db, UNTR), {
        ...UNTR_BUILT,
        builtDays: [
          {
            day: DAY,
            buildVersion: BROKER_TOTALS_VERSION,
            builtAt: "2026-11-09T10:31:00.000Z",
            missingTrades: 0,
          },
        ],
      })
    })
  )
})

// A day's database that fails each statement `fails` picks, as the Durable
// Object's storage throws, and its broker totals DB.
const cutDay = () => {
  const base = memorySql()
  const db = memoryBrokerTotalsDb()
  const cut = { fails: (_query: string) => false }
  const sql: Sql = {
    ...base,
    exec: (query, ...bindings) =>
      cut.fails(query)
        ? Effect.runSync(Effect.fail(new Error("Storage statement failed")))
        : base.exec(query, ...bindings),
  }
  // The tape and every trade's codes held by 16:00, the clock left at the
  // 17:00 seal.
  const completeAtSeal = Effect.gen(function* () {
    yield* at("09:01:10")
    const day = yield* tradingDay(sql, [], db.layer)
    yield* day.trades(TAPE)
    yield* at("16:00:00")
    yield* day.brokerCodes("Ajaib", CODES, 7)
    yield* at("17:00:00")
    return day
  })
  return { db, sql, cut, completeAtSeal }
}

// Review of spec apinrdw/kumora#554: a failure past the sealed marker left a
// buildable day marked due with no build wake.
describe("a seal cut off by a failed statement", () => {
  it.effect(
    "builds the day's broker totals after its retry alarm when the tape summary's insert failed",
    () =>
      Effect.gen(function* () {
        const fixture = cutDay()
        const day = yield* fixture.completeAtSeal
        fixture.cut.fails = (query) => query.includes("INTO tape_summary")
        yield* day.alarm
        fixture.cut.fails = () => false
        assert.deepStrictEqual(yield* read(fixture.db, UNTR), NOTHING)

        yield* at("17:01:00")
        yield* day.alarmsDue()
        assert.deepStrictEqual(yield* read(fixture.db, UNTR), {
          ...UNTR_BUILT,
          builtDays: [
            { ...UNTR_BUILT.builtDays[0], builtAt: "2026-11-09T10:01:00.000Z" },
          ],
        })
      })
  )

  it.effect(
    "builds the day at its seal when the tape summary's insert failed once",
    () =>
      Effect.gen(function* () {
        const fixture = cutDay()
        const day = yield* fixture.completeAtSeal
        let failures = 1
        fixture.cut.fails = (query) =>
          query.includes("INTO tape_summary") && failures-- > 0
        yield* day.alarmsDue()
        assert.deepStrictEqual((yield* read(fixture.db, UNTR)).builtDays, [
          { ...UNTR_BUILT.builtDays[0], builtAt: "2026-11-09T10:00:00.000Z" },
        ])
      })
  )

  it.effect(
    "at any one statement of it or its totals build ends sealed and built a minute later, no wake left",
    () =>
      withLines("Order flow storage", (lines) =>
        Effect.gen(function* () {
          const uncut = cutDay()
          const sealing = yield* uncut.completeAtSeal
          const statements: Array<string> = []
          uncut.cut.fails = (query) => {
            statements.push(query)
            return false
          }
          yield* sealing.alarmsDue()
          assert.isAbove(statements.length, 0)

          for (const [index, statement] of statements.entries()) {
            const cutAt = `statement ${index}: ${statement}`
            const fixture = cutDay()
            const day = yield* fixture.completeAtSeal
            let left = index
            fixture.cut.fails = () => left-- === 0
            const logged = lines.length
            yield* day.alarmsDue()
            yield* at("17:01:00")
            yield* day.alarmsDue()

            assert.isTrue(yield* isSealed(day), cutAt)
            const built = yield* read(fixture.db, UNTR)
            assert.lengthOf(built.builtDays, 1, cutAt)
            assert.deepStrictEqual(built.totals, UNTR_BUILT.totals, cutAt)
            assert.isAbove(lines.length, logged, cutAt)
            yield* day.evicted
            const restarted = yield* tradingDay(
              fixture.sql,
              [],
              fixture.db.layer
            )
            assert.deepStrictEqual(restarted.alarms, [], cutAt)
          }
        })
      )
  )
})

// A day of 1,000 trades: its gate lets 1 missing trade build, 2 not.
const N = 1_000

// Walk rows of trades `from`..N with fields, but none for `unfilled` and
// codes alone for `codesOnly`.
const walkRows = (
  from: number,
  unfilled: ReadonlyArray<number>,
  codesOnly: ReadonlyArray<number> = []
) =>
  Array.from({ length: N - from + 1 }, (_, offset) => from + offset)
    .filter((number) => !unfilled.includes(number))
    .map((number) =>
      codesOnly.includes(number)
        ? ([number, "AK F CC D"] as const)
        : ([number, "AK F CC D", WALKED] as const)
    )

// When the day's broker totals were built and the trades they missed, as
// the DB reads them.
const builds = (db: ReturnType<typeof memoryBrokerTotalsDb>) =>
  Effect.map(read(db, UNTR), ({ builtDays }) =>
    builtDays.map((built) => [built.builtAt, built.missingTrades])
  )

describe("a sealed day missing at most 0.1% of its trades", () => {
  it.effect(
    "builds once a batch brings its missing trades from 0.2% to 0.1%, and rebuilds once a later one fills the last",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes(
          "Ajaib",
          [...CODES, ...walkRows(8, [], [500, 600])],
          N
        )
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [])

        yield* at("17:40:00")
        yield* day.brokerCodes("Ajaib", [[600, "AK F CC D", WALKED]])
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T10:40:00.000Z", 1],
        ])

        yield* at("18:00:00")
        yield* day.brokerCodes("Ajaib", [[500, "AK F CC D", WALKED]])
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:05:00.000Z", 0],
        ])
      })
  )

  it.effect(
    "rebuilds with its new missing count once a later end raises N past a trade no site sends",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", [...CODES, ...walkRows(8, [N])], N - 1)
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T10:30:00.000Z", 0],
        ])

        yield* at("18:00:00")
        yield* day.brokerCodes("Stockbit", [], N)
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:05:00.000Z", 1],
        ])
      })
  )

  it.effect(
    "reads as a gap once a later end pushes it past 0.1% missing, and rebuilds once a batch brings it back",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", [...CODES, ...walkRows(8, [N])], N - 1)
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T10:30:00.000Z", 0],
        ])

        yield* at("18:00:00")
        yield* day.brokerCodes("Stockbit", [], N + 1)
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* read(db, UNTR), NOTHING)
        const rows = (table: string) =>
          db.database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()
        assert.deepStrictEqual(
          [rows("built_days"), rows("totals"), rows("candles")],
          [{ n: 0 }, { n: 0 }, { n: 0 }]
        )

        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])
        yield* at("18:35:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:35:00.000Z", 1],
        ])
      })
  )

  it.effect("of walks, with a trade no site ever sends, seals and builds", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      yield* at("17:30:00")
      const day = yield* tradingDay(memorySql(), [], db.layer)
      yield* day.brokerCodes("Ajaib", walkRows(1, [700]), N)
      yield* day.alarmsDue()
      assert.isTrue(yield* isSealed(day))
      assert.deepStrictEqual(yield* builds(db), [
        ["2026-11-09T10:30:00.000Z", 1],
      ])
    })
  )

  // Production's 2026-11-17: sealed while its gate was still complete-only,
  // so never marked for a build, then buildable at the next start.
  const sealedUnbuilt = Effect.fnUntraced(function* (
    sql: ReturnType<typeof memorySql>,
    unfilled: ReadonlyArray<number>
  ) {
    yield* at("09:01:10")
    const unbuilt = yield* tradingDay(sql)
    yield* unbuilt.trades(TAPE)
    yield* at("17:00:00")
    yield* unbuilt.alarm
    yield* unbuilt.brokerCodes("Ajaib", [...CODES, ...walkRows(8, unfilled)], N)
    yield* unbuilt.evicted
  })

  it.effect(
    "builds on the alarm once restarted, never marked for a build",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const sql = memorySql()
        yield* sealedUnbuilt(sql, [500])

        yield* at("17:30:00")
        const day = yield* tradingDay(sql, [], db.layer)
        assert.deepStrictEqual(day.alarms, [wib("17:30:00")])
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T10:30:00.000Z", 1],
        ])
      })
  )

  it.effect("arms nothing once restarted while not buildable", () =>
    Effect.gen(function* () {
      const db = memoryBrokerTotalsDb()
      const sql = memorySql()
      yield* sealedUnbuilt(sql, [500, 600])

      yield* at("17:30:00")
      const day = yield* tradingDay(sql, [], db.layer)
      assert.deepStrictEqual(day.alarms, [])
      assert.deepStrictEqual(yield* builds(db), [])
    })
  )
})

describe("a held trade", () => {
  it("carries its board as the tape's Board, not a bare string", () => {
    type Page = Effect.Success<ReturnType<BrokerCodesStore["heldTradesPage"]>>
    expectTypeOf<NonNullable<Page>["trades"][number]["board"]>().toEqualTypeOf<
      RunningTrade["board"]
    >()
  })
})

// Market Summary asks a sealed day unbuilt past the reconcile whether it can
// still build (spec apinrdw/kumora#1045, "Late data"): the object answers
// from what the reconcile or its last build found, never a scan of its
// trades.
describe("whether a sealed day is unbuildable", () => {
  it.effect(
    "says so once the reconcile finds it unbuildable, and no longer once a batch makes it buildable",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", CODES.slice(0, 6), 7)
        yield* day.alarm
        // Not yet decided: the reconcile hasn't passed it.
        assert.isFalse(yield* day.unbuildable)

        yield* at("18:00:00")
        assert.isFalse(yield* day.reconcile)
        assert.isTrue(yield* day.unbuildable)

        yield* at("18:30:00")
        yield* day.brokerCodes("Stockbit", CODES.slice(6))
        assert.isFalse(yield* day.unbuildable)
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:30:00.000Z", 0],
        ])
        assert.isFalse(yield* day.unbuildable)
      })
  )

  it.effect(
    "says so once a built day a later end pushed past 0.1% missing loses its figures, and no longer once it rebuilds",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", [...CODES, ...walkRows(8, [N])], N - 1)
        yield* day.alarm
        assert.isFalse(yield* day.unbuildable)

        yield* at("18:00:00")
        yield* day.brokerCodes("Stockbit", [], N + 1)
        yield* at("18:05:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [])
        assert.isTrue(yield* day.unbuildable)

        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])
        yield* at("18:35:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:35:00.000Z", 1],
        ])
        assert.isFalse(yield* day.unbuildable)
      })
  )

  // A built day a later end pushed past 0.1% missing, its figures lost on
  // the rebuild that found it unbuildable.
  const lostDay = Effect.fnUntraced(function* (
    db: ReturnType<typeof memoryBrokerTotalsDb>,
    sql = memorySql()
  ) {
    const day = yield* sealedDay(db, sql)
    yield* at("17:30:00")
    yield* day.brokerCodes("Ajaib", [...CODES, ...walkRows(8, [N])], N - 1)
    yield* day.alarm
    yield* at("18:00:00")
    yield* day.brokerCodes("Stockbit", [], N + 1)
    yield* at("18:05:00")
    yield* day.alarm
    assert.deepStrictEqual(yield* builds(db), [])
    assert.isTrue(yield* day.unbuildable)
    return day
  })

  it.effect(
    "no longer says so from the batch that arms the rebuild of a day that lost its figures, before the rebuild runs",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* lostDay(db)

        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])
        assert.deepStrictEqual(day.alarms.at(-1), wib("18:35:00"))
        assert.isFalse(yield* day.unbuildable)
        assert.deepStrictEqual(yield* builds(db), [])
      })
  )

  it.effect(
    "stays undecided while the armed rebuild fails, until its next try lands",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* lostDay(db)
        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])

        yield* at("18:35:00")
        db.failBatch = () => true
        yield* day.alarm
        db.failBatch = undefined
        assert.deepStrictEqual(day.alarms.at(-1), wib("18:36:00"))
        assert.isFalse(yield* day.unbuildable)

        yield* at("18:36:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:36:00.000Z", 1],
        ])
        assert.isFalse(yield* day.unbuildable)
      })
  )

  it.effect(
    "stays undecided while a rebuild is armed, though the reconcile finds it unbuildable, until that rebuild finds the same",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* sealedDay(db)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", [...CODES, ...walkRows(8, [N])], N - 1)
        yield* day.alarm
        yield* at("17:58:00")
        yield* day.brokerCodes("Stockbit", [], N + 1)
        assert.deepStrictEqual(day.alarms.at(-1), wib("18:03:00"))

        yield* at("18:00:00")
        assert.isFalse(yield* day.reconcile)
        assert.isFalse(yield* day.unbuildable)

        yield* at("18:03:00")
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [])
        assert.isTrue(yield* day.unbuildable)
      })
  )

  it.effect(
    "is undecided once the reconcile poke arms the build of a day found unbuildable",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const day = yield* lostDay(db)
        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])

        yield* at("18:31:00")
        assert.isTrue(yield* day.reconcile)
        assert.deepStrictEqual(day.alarms.at(-1), wib("18:31:00"))
        assert.isFalse(yield* day.unbuildable)
        yield* day.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:31:00.000Z", 1],
        ])
        assert.isFalse(yield* day.unbuildable)
      })
  )

  // A day found unbuildable, by what it holds: `fact` is its broker totals
  // fact then.
  const FOUND_UNBUILDABLE = [
    {
      fact: "none",
      // Never buildable, as the reconcile found it.
      found: Effect.fnUntraced(function* (
        db: ReturnType<typeof memoryBrokerTotalsDb>,
        sql: ReturnType<typeof memorySql>
      ) {
        const day = yield* sealedDay(db, sql)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", CODES.slice(0, 6), 7)
        yield* at("18:00:00")
        assert.isFalse(yield* day.reconcile)
        return day
      }),
      repair: CODES.slice(6),
      missing: 0,
    },
    {
      fact: "due",
      // Buildable at the batch that armed its build, not at the build: an
      // end raised N first.
      found: Effect.fnUntraced(function* (
        db: ReturnType<typeof memoryBrokerTotalsDb>,
        sql: ReturnType<typeof memorySql>
      ) {
        const day = yield* sealedDay(db, sql)
        yield* at("17:30:00")
        yield* day.brokerCodes("Ajaib", CODES, 7)
        yield* day.brokerCodes("Stockbit", [[8, "AK F CC D"]], 8)
        yield* day.alarm
        return day
      }),
      repair: [[8, "AK F CC D", WALKED]] as const,
      missing: 0,
    },
    {
      fact: "stale",
      found: lostDay,
      repair: [[N, "AK F CC D", WALKED]] as const,
      missing: 1,
    },
  ]

  it.effect.each(FOUND_UNBUILDABLE)(
    "still says so once the object restarts, arming no build, its broker totals fact $fact, until a batch arms one",
    ({ found, repair, missing }) =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const sql = memorySql()
        const day = yield* found(db, sql)
        assert.isTrue(yield* day.unbuildable)
        yield* day.evicted

        yield* at("19:00:00")
        const restarted = yield* tradingDay(sql, [], db.layer)
        assert.deepStrictEqual(restarted.alarms, [])
        assert.isTrue(yield* restarted.unbuildable)

        yield* restarted.brokerCodes("Ajaib", repair)
        assert.lengthOf(restarted.alarms, 1)
        assert.isFalse(yield* restarted.unbuildable)
        yield* at("19:05:00")
        yield* restarted.alarm
        assert.deepStrictEqual(
          (yield* builds(db)).map(([, missed]) => missed),
          [missing]
        )
        assert.isFalse(yield* restarted.unbuildable)
      })
  )

  it.effect(
    "is undecided still once the object restarts with the rebuild armed",
    () =>
      Effect.gen(function* () {
        const db = memoryBrokerTotalsDb()
        const sql = memorySql()
        const day = yield* lostDay(db, sql)
        yield* at("18:30:00")
        yield* day.brokerCodes("Ajaib", [[N, "AK F CC D", WALKED]])
        yield* day.evicted

        yield* at("18:32:00")
        const restarted = yield* tradingDay(sql, [], db.layer)
        assert.deepStrictEqual(restarted.alarms, [wib("18:35:00")])
        assert.isFalse(yield* restarted.unbuildable)
        yield* at("18:35:00")
        yield* restarted.alarm
        assert.deepStrictEqual(yield* builds(db), [
          ["2026-11-09T11:35:00.000Z", 1],
        ])
        assert.isFalse(yield* restarted.unbuildable)
      })
  )
})
