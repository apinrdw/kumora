// Investor Harbor's closes (spec apinrdw/kumora#790, "Rupiah values"): the
// as-of day's candles of the stocks in view, over memory D1s.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer, Logger } from "effect"

import {
  CustodianId,
  HolderKey,
  type InvestorHarborQuery,
} from "@/domain/holdings"
import {
  BrokerTotalsDb,
  BrokerTotalsDbError,
  writeBuiltDay,
} from "@/server/broker-totals/db"
import { investorHarborRead } from "@/server/holdings/investor-harbor"

import {
  memoryBrokerTotalsDb,
  type MemoryBrokerTotalsDb,
} from "../broker-totals/memory-broker-totals-db.ts"
import { seedAbove5AtCap } from "./above-5-at-cap.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"

const PREV = "2026-01-02"
const DAY = "2026-01-05"
const AAAA = StockCode.make("AAAA")
const BBBB = StockCode.make("BBBB")
const CCCC = StockCode.make("CCCC")
const HUB = HolderKey.make("HUB NOMINEE")

// Three stocks on both days. HUB holds AAAA and BBBB.
const holdings = () => {
  const db = memoryHoldingsDb()
  seedAbove5AtCap(db, [PREV, DAY], [AAAA, BBBB, CCCC], 2)
  db.database
    .prepare(
      `UPDATE above_5_holder SET holder_key = ?
        WHERE stock_code <> ? AND holder_key LIKE 'HOLDER ' || stock_code || ' 0X%'`
    )
    .run(HUB, CCCC)
  db.database.exec("UPDATE above_5_account SET custodian = 'PT HUB CUSTODIAN'")
  return db
}

const build = (
  db: MemoryBrokerTotalsDb,
  day: string,
  closes: Readonly<Record<string, number>>
) =>
  writeBuiltDay(
    WibDate.make(day),
    {
      totals: [],
      candles: Object.entries(closes).map(([code, close]) => ({
        code: StockCode.make(code),
        open: close - 5,
        high: close + 10,
        low: close - 10,
        close,
        volume: 1,
        value: close * 100,
        trades: 1,
      })),
      missingTrades: 0,
    },
    1,
    DateTime.makeUnsafe("2026-01-05T10:00:00Z")
  ).pipe(Effect.provide(db.layer))

const built = Effect.gen(function* () {
  const db = memoryBrokerTotalsDb()
  yield* build(db, PREV, { AAAA: 100, BBBB: 200, CCCC: 300 })
  yield* build(db, DAY, { AAAA: 110, BBBB: 210, CCCC: 310 })
  return db
})

const mapOf = (
  focus: InvestorHarborQuery["focus"],
  totals: Layer.Layer<BrokerTotalsDb>,
  day?: string
) =>
  investorHarborRead({
    focus,
    day: day === undefined ? undefined : WibDate.make(day),
  }).pipe(Effect.provide(Layer.merge(holdings().layer, totals)))

const ofStock = { kind: "stock", code: AAAA } as const

describe("Investor Harbor's closes", () => {
  it.effect("are each viewed stock's on the newest day, opened on no day", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const read = yield* mapOf(ofStock, layer)
      assert.strictEqual(read.day, DAY)
      // AAAA and, by HUB, BBBB; CCCC isn't in view.
      assert.deepStrictEqual(read.closes, [
        { code: AAAA, close: 110 },
        { code: BBBB, close: 210 },
      ])
    })
  )

  it.effect("are a holder focus's stocks' on a picked day", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const read = yield* mapOf({ kind: "holder", key: HUB }, layer, PREV)
      assert.deepStrictEqual(read.closes, [
        { code: AAAA, close: 100 },
        { code: BBBB, close: 200 },
      ])
    })
  )

  it.effect("have none for a stock untraded that day, traded another", () =>
    Effect.gen(function* () {
      const db = yield* built
      yield* build(db, DAY, { BBBB: 210 })
      const read = yield* mapOf(ofStock, db.layer)
      assert.deepStrictEqual(read.closes, [{ code: BBBB, close: 210 }])
    })
  )

  it.effect("are none on a day not built, whatever candles it holds", () =>
    Effect.gen(function* () {
      const db = yield* built
      db.database.prepare("DELETE FROM built_days WHERE day = ?").run(DAY)
      assert.deepStrictEqual((yield* mapOf(ofStock, db.layer)).closes, [])
      const before = yield* mapOf(ofStock, db.layer, PREV)
      assert.deepStrictEqual(
        before.closes.map(({ close }) => close),
        [100, 200]
      )
    })
  )

  it.effect("are none on a refused day, though it is built", () =>
    Effect.gen(function* () {
      const db = yield* built
      yield* build(db, "2026-01-06", { AAAA: 120 })
      const read = yield* mapOf(ofStock, db.layer, "2026-01-06")
      assert.strictEqual(read.refused, "2026-01-06")
      assert.deepStrictEqual(read.closes, [])
    })
  )

  it.effect("are none for a custodian focus or the landing view", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const custodian = yield* mapOf(
        {
          kind: "custodian",
          id: CustodianId.make("NAME:CUSTODIAN HUB"),
        },
        layer
      )
      assert.isNotEmpty(custodian.links)
      assert.deepStrictEqual(custodian.closes, [])
      assert.deepStrictEqual((yield* mapOf(undefined, layer)).closes, [])
    })
  )

  it.effect("are none when their read fails, and the map is drawn", () =>
    Effect.gen(function* () {
      const logged: Array<unknown> = []
      const read = yield* mapOf(
        ofStock,
        Layer.succeed(
          BrokerTotalsDb,
          BrokerTotalsDb.of({
            batch: () =>
              Effect.fail(new BrokerTotalsDbError({ cause: "D1 is down" })),
          })
        )
      ).pipe(
        Effect.provide(
          Logger.layer([Logger.make(({ message }) => logged.push(message))])
        )
      )
      assert.strictEqual(read.links.length, 2)
      assert.strictEqual(read.day, DAY)
      assert.deepStrictEqual(read.closes, [])
      assert.include(
        JSON.stringify(logged),
        "Investor Harbor's closes not read"
      )
    })
  )

  it.effect("leave out a candle under no stock code", () =>
    Effect.gen(function* () {
      const db = yield* built
      db.database
        .prepare(
          "INSERT INTO candles VALUES ('no code', ?, 1, 1, 1, 1, 1, 1, 1)"
        )
        .run(DAY)
      assert.lengthOf((yield* mapOf(ofStock, db.layer)).closes, 2)
    })
  )
})
