// Investor Harbor's closes (spec apinrdw/kumora#790, "Rupiah values"): the
// as-of day's candles of the stocks in view, over memory D1s.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Clock, DateTime, Effect, Fiber, Layer, Logger } from "effect"
import { TestClock } from "effect/testing"

import {
  CustodianId,
  HolderKey,
  type InvestorHarborQuery,
} from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import { nodeDetailsOf } from "@/lib/investor-harbor-details"
import { nodeId } from "@/lib/investor-harbor-ids"
import { ArchiveDb } from "@/server/archive/archive-db"
import {
  BrokerTotalsDb,
  BrokerTotalsDbError,
  writeBuiltDay,
} from "@/server/broker-totals/db"
import { HoldingsDb } from "@/server/holdings/db"
import { investorHarborRead } from "@/server/holdings/investor-harbor"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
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
const LONE = HolderKey.make("HOLDER LONE")

// Three stocks on both days. HUB holds AAAA and BBBB, LONE CCCC alone.
const holdings = () => {
  const db = memoryHoldingsDb()
  seedAbove5AtCap(db, [PREV, DAY], [AAAA, BBBB, CCCC], 2)
  db.database
    .prepare(
      `UPDATE above_5_holder SET holder_key = ?
        WHERE stock_code <> ? AND holder_key LIKE 'HOLDER ' || stock_code || ' 0X%'`
    )
    .run(HUB, CCCC)
  db.database
    .prepare(
      `UPDATE above_5_holder SET holder_key = ?
        WHERE stock_code = ? AND holder_key LIKE 'HOLDER CCCC 0X%'`
    )
    .run(LONE, CCCC)
  db.database.exec("UPDATE above_5_account SET custodian = 'PT HUB CUSTODIAN'")
  // LONE's stored move in CCCC: up 100 shares.
  db.database
    .prepare(
      `INSERT INTO above_5_move
      SELECT data_date, stock_code, holder_key || '#1', issuer_name,
        holder_key, '[]', NULL, 'up', '[]', 100, 500, 501, 1, '[]', NULL
      FROM above_5_holder WHERE holder_key = ?`
    )
    .run(LONE)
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
  investorHarborRead(
    {
      focus,
    },
    day === undefined ? undefined : WibDate.make(day)
  ).pipe(
    Effect.provide(
      Layer.mergeAll(holdings().layer, totals, memoryArchiveDb().layer)
    )
  )

const ofStock = { kind: "stock", code: AAAA } as const

const ofCustodian = {
  kind: "custodian",
  id: CustodianId.make("NAME:CUSTODIAN HUB"),
} as const

// `focus`'s map with each batch of any database held open for a second,
// and the seconds it took: its trips in turn.
const tripsOf = Effect.fnUntraced(function* (
  focus: InvestorHarborQuery["focus"],
  totals: Layer.Layer<BrokerTotalsDb>,
  day?: string
) {
  const holdingsDb = yield* HoldingsDb.pipe(Effect.provide(holdings().layer))
  const totalsDb = yield* BrokerTotalsDb.pipe(Effect.provide(totals))
  const archiveDb = yield* ArchiveDb.pipe(
    Effect.provide(memoryArchiveDb().layer)
  )
  const map = yield* investorHarborRead(
    { focus },
    day === undefined ? undefined : WibDate.make(day)
  ).pipe(
    Effect.zip(Clock.currentTimeMillis),
    Effect.provideService(
      HoldingsDb,
      HoldingsDb.of({
        batch: (statements) =>
          Effect.delay(holdingsDb.batch(statements), "1 second"),
      })
    ),
    Effect.provideService(
      BrokerTotalsDb,
      BrokerTotalsDb.of({
        batch: (statements) =>
          Effect.delay(totalsDb.batch(statements), "1 second"),
      })
    ),
    Effect.provideService(
      ArchiveDb,
      ArchiveDb.of({
        batch: (statements) =>
          Effect.delay(archiveDb.batch(statements), "1 second"),
      })
    ),
    Effect.forkChild
  )
  const start = yield* Clock.currentTimeMillis
  yield* TestClock.adjust("1 minute")
  const [read, end] = yield* Fiber.join(map)
  return { read, trips: (end - start) / 1000 }
})

describe("Investor Harbor's closes", () => {
  it.effect("and splits are read beside the map, in no trip of their own", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const stock = yield* tripsOf(ofStock, layer)
      const holder = yield* tripsOf({ kind: "holder", key: HUB }, layer)
      // Its spellings of the day come first.
      const custodian = yield* tripsOf(ofCustodian, layer)
      assert.deepStrictEqual(
        [stock, holder, custodian].map(({ trips }) => trips),
        [1, 1, 2]
      )
      assert.deepStrictEqual(
        [stock, holder, custodian].map(({ read }) => read.closes.length),
        [2, 2, 3]
      )
    })
  )

  // A list that comes the next trading day: two days are built after its own.
  it.effect("are read beside a map of the third newest built day", () =>
    Effect.gen(function* () {
      const db = yield* built
      yield* build(db, "2026-01-06", { AAAA: 120, BBBB: 220 })
      yield* build(db, "2026-01-07", { AAAA: 130, BBBB: 230 })
      const { read, trips } = yield* tripsOf(ofStock, db.layer)
      assert.strictEqual(trips, 1)
      assert.deepStrictEqual(read.closes, [
        { code: AAAA, close: 110 },
        { code: BBBB, close: 210 },
      ])
    })
  )

  it.effect("are read alone for a map older than the newest built days", () =>
    Effect.gen(function* () {
      const db = yield* built
      yield* build(db, "2026-01-06", { AAAA: 120, BBBB: 220 })
      yield* build(db, "2026-01-07", { AAAA: 130, BBBB: 230 })
      yield* build(db, "2026-01-08", { AAAA: 140, BBBB: 240 })
      const older = yield* tripsOf(ofStock, db.layer)
      assert.strictEqual(older.trips, 2)
      assert.deepStrictEqual(older.read.closes, [
        { code: AAAA, close: 110 },
        { code: BBBB, close: 210 },
      ])
      // Not built, it has none there either.
      db.database.prepare("DELETE FROM built_days WHERE day = ?").run(DAY)
      assert.deepStrictEqual((yield* mapOf(ofStock, db.layer)).closes, [])
    })
  )

  it.effect("are none on a day not built between built ones", () =>
    Effect.gen(function* () {
      const db = yield* built
      yield* build(db, "2026-01-06", { AAAA: 120, BBBB: 220 })
      db.database.prepare("DELETE FROM built_days WHERE day = ?").run(DAY)
      const { read, trips } = yield* tripsOf(ofStock, db.layer)
      assert.strictEqual(trips, 1)
      assert.deepStrictEqual(read.closes, [])
    })
  )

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
      assert(before.closes !== "not read")
      assert.deepStrictEqual(
        before.closes.map(({ close }) => close),
        [100, 200]
      )
    })
  )

  it.effect(
    "are none as of a day with no above-5% report, though it is built",
    () =>
      Effect.gen(function* () {
        const db = yield* built
        yield* build(db, "2026-01-06", { AAAA: 120 })
        const read = yield* mapOf(ofStock, db.layer, "2026-01-06")
        assert.isUndefined(read.day)
        assert.deepStrictEqual(read.closes, [])
      })
  )

  it.effect("are a custodian focus's stocks', and none with no focus", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const custodian = yield* mapOf(ofCustodian, layer)
      assert.deepStrictEqual(custodian.closes, [
        { code: AAAA, close: 110 },
        { code: BBBB, close: 210 },
        { code: CCCC, close: 310 },
      ])
      assert.deepStrictEqual((yield* mapOf(undefined, layer)).closes, [])
    })
  )

  // A selected holder's details on a custodian's map read every figure a
  // stock's map shows of the same holding (codex review of
  // apinrdw/kumora#893, round 6).
  it.effect("value a custodian focus's holder as its stock's map does", () =>
    Effect.gen(function* () {
      const { layer } = yield* built
      const details = Effect.fnUntraced(function* (
        focus: InvestorHarborQuery["focus"],
        holder: HolderKey
      ) {
        const view = yield* investorHarborView(yield* mapOf(focus, layer))
        assert.isDefined(view.focus)
        return yield* nodeDetailsOf(view.focus, yield* nodeId("holder", holder))
      })
      const read = yield* mapOf(ofCustodian, layer)
      const holding = read.links.find(({ holder }) => holder === LONE)
      assert.isDefined(holding)
      const through = yield* details(ofCustodian, LONE)
      const ofItsStock = yield* details({ kind: "stock", code: CCCC }, LONE)
      assert.strictEqual(through?.stake.value, holding.shares * 310)
      assert.strictEqual(through?.holding?.moveValue, 100 * 310)
      assert.deepStrictEqual(through?.holding, ofItsStock?.holding)
      assert.deepStrictEqual(through?.stake, ofItsStock?.stake)
      assert.deepStrictEqual(through?.accounts, ofItsStock?.accounts)
    })
  )

  // The day is among the newest built ones, or older and read alone.
  for (const [which, fails] of [
    ["the newest days'", () => true],
    ["an older day's alone", (sql: string) => sql.includes("day = ?1")],
  ] as const)
    it.effect(`say so when ${which} can't be read, and the map is drawn`, () =>
      Effect.gen(function* () {
        const db = yield* built
        for (const day of ["2026-01-06", "2026-01-07", "2026-01-08"])
          yield* build(db, day, { AAAA: 120 })
        const logged: Array<unknown> = []
        const read = yield* mapOf(
          ofStock,
          Layer.effect(
            BrokerTotalsDb,
            Effect.map(BrokerTotalsDb, (totals) =>
              BrokerTotalsDb.of({
                ...totals,
                batch: (statements) =>
                  statements.some(({ sql }) => fails(sql))
                    ? Effect.fail(
                        new BrokerTotalsDbError({ cause: "D1 is down" })
                      )
                    : totals.batch(statements),
              })
            )
          ).pipe(Layer.provide(db.layer))
        ).pipe(
          Effect.provide(
            Logger.layer([Logger.make(({ message }) => logged.push(message))])
          )
        )
        assert.strictEqual(read.links.length, 2)
        assert.strictEqual(read.day, DAY)
        assert.strictEqual(read.closes, "not read")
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
