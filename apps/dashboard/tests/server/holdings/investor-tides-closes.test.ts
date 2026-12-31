// Investor Tides' closes and tides: the selected day's closes of its movers
// and each strip day's tide, from the broker totals' candles of built days,
// over memory D1s.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer, Logger } from "effect"

import { investorTidesView } from "@/lib/investor-tides"
import {
  BrokerTotalsDb,
  BrokerTotalsDbError,
  writeBuiltDay,
} from "@/server/broker-totals/db"
import { deriveMoveDay } from "@/server/holdings/above-5-moves"
import { investorTidesRead } from "@/server/holdings/investor-tides"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import {
  memoryBrokerTotalsDb,
  type MemoryBrokerTotalsDb,
} from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"

const DAYS = ["2026-11-19", "2026-11-20"] as const

// AAAA: ALPHA up 100,000 shares, BRAVO off the list from 6.00%, CHARLIE new
// at 8.00%. BBBB: DELTA down 50,000 shares.
const holdings = () => {
  const db = memoryHoldingsDb()
  const day = db.database.prepare(
    "INSERT INTO above_5_day VALUES (?, 'sha', 1, '2026-11-21T00:00:00Z')"
  )
  const holder = db.database.prepare(
    "INSERT INTO above_5_holder VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  )
  const account = db.database.prepare(
    `INSERT INTO above_5_account VALUES
      (?, ?, ?, 1, 'PT MANDIRI SEKURITAS', ?, 'local', NULL, NULL, ?)`
  )
  const hold = (
    date: string,
    code: string,
    seq: number,
    name: string,
    shares: number,
    stake: number
  ) => {
    holder.run(date, code, seq, `${code} TBK`, name, name, shares, stake)
    account.run(date, code, seq, name, shares)
  }
  for (const date of DAYS) day.run(date)
  const [before, now] = DAYS
  hold(before, "AAAA", 1, "ALPHA", 1_000_000, 1000)
  hold(before, "AAAA", 2, "BRAVO", 600_000, 600)
  hold(before, "BBBB", 1, "DELTA", 2_000_000, 2000)
  hold(now, "AAAA", 1, "ALPHA", 1_100_000, 1100)
  hold(now, "AAAA", 2, "CHARLIE", 800_000, 800)
  hold(now, "BBBB", 1, "DELTA", 1_950_000, 1950)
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
        open: close,
        high: close,
        low: close,
        close,
        volume: 1,
        value: close * 100,
        trades: 1,
      })),
      missingTrades: 0,
    },
    1,
    DateTime.makeUnsafe("2026-11-20T10:00:00Z")
  ).pipe(Effect.provide(db.layer))

const readWith = (totals: Layer.Layer<BrokerTotalsDb>) =>
  Effect.gen(function* () {
    const db = holdings()
    for (const date of DAYS)
      yield* deriveMoveDay(WibDate.make(date)).pipe(
        Effect.provide(Layer.merge(db.layer, memoryArchiveDb().layer))
      )
    return yield* investorTidesRead({ kind: "daily" }).pipe(
      Effect.provide(Layer.mergeAll(db.layer, totals, memoryArchiveDb().layer))
    )
  })

describe("Investor Tides' closes", () => {
  it.effect(
    "value the day's movers at their close, its strip day to the same tide",
    () =>
      Effect.gen(function* () {
        const totals = memoryBrokerTotalsDb()
        // BBBB didn't trade on the day.
        yield* build(totals, DAYS[1], { AAAA: 1_000, CCCC: 5 })
        const read = yield* readWith(totals.layer)
        assert.deepStrictEqual(read.closes, [
          { code: StockCode.make("AAAA"), close: 1_000 },
        ])
        const view = yield* investorTidesView(read)
        assert.isDefined(view)
        const [aaaa, bbbb] = view?.stocks ?? []
        assert.strictEqual(aaaa?.code, "AAAA")
        // ALPHA +100,000; CHARLIE 800,000 × (1 − 5/8); BRAVO 600,000 × (1 − 5/6).
        assert.closeTo(
          aaaa?.tide ?? 0,
          (100_000 + 800_000 * (3 / 8) - 600_000 * (1 / 6)) * 1_000,
          1e-3
        )
        assert.deepInclude(bbbb, { tide: undefined, untided: "no close" })
        // The strip's SQL counts the shares the view model does.
        const day = read.strip.find(({ period }) => period === DAYS[1])
        assert.closeTo(day?.tide?.in ?? 0, view?.tide?.in ?? -1, 1e-3)
        assert.closeTo(day?.tide?.out ?? 0, view?.tide?.out ?? -1, 1e-3)
      })
  )

  it.effect("leave a strip day without a built day untided", () =>
    Effect.gen(function* () {
      const read = yield* readWith(memoryBrokerTotalsDb().layer)
      assert.deepStrictEqual(read.closes, [])
      assert.deepStrictEqual(
        read.strip.map(({ period, tide }) => ({ period, tide })),
        [{ period: WibDate.make(DAYS[1]), tide: undefined }]
      )
    })
  )

  it.effect("say so when they can't be read, and the page reads", () =>
    Effect.gen(function* () {
      const logged: Array<unknown> = []
      const read = yield* readWith(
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
      assert.lengthOf(read.lines, 4)
      assert.strictEqual(read.closes, "not read")
      assert.include(JSON.stringify(logged), "Investor Tides' closes not read")
      const view = yield* investorTidesView(read)
      assert.deepStrictEqual(
        view?.stocks.map(({ tide, untided }) => [tide, untided]),
        [
          [undefined, "not read"],
          [undefined, "not read"],
        ]
      )
    })
  )
})
