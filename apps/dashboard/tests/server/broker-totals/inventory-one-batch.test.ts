// The Broker inventory tab's read waits for one database trip
// (apinrdw/kumora#1295) and answers as the read of the built span and then
// of the range did.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import {
  customWindow,
  type InventoryWindow,
  RANGE_PRESETS,
  rangeStart,
  shiftDay,
} from "@/lib/inventory-view"
import { ArchiveDb } from "@/server/archive/archive-db"
import {
  BrokerTotalsDb,
  readBuiltSpan,
  writeBuiltDay,
  type DayBuild,
} from "@/server/broker-totals/db"
import { brokerInventory } from "@/server/broker-totals/inventory"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "./memory-broker-totals-db.ts"
import { readBrokerTotals } from "./two-step-read.ts"

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")
const BUILT_AT = DateTime.makeUnsafe("2026-11-11T10:00:00Z")
const day = (date: string) => WibDate.make(date)

// A small seeded generator, so a failing case can be rerun.
const random = (seed: number) => {
  let state = seed
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}

const row = (code: StockCode, figure: number): DayBuild => ({
  totals: (["D", "F"] as const).map((investorType) => ({
    code,
    broker: BrokerCode.make(figure % 2 === 0 ? "YP" : "AK"),
    investorType,
    buyLots: figure,
    buyValue: figure * 100,
    sellLots: figure + 1,
    sellValue: figure * 200,
    buyFreq: figure + 2,
    sellFreq: figure + 3,
  })),
  candles: [
    {
      code,
      open: figure,
      high: figure + 3,
      low: figure - 1,
      close: figure + 1,
      volume: figure * 2,
      value: figure * 300,
      trades: figure + 5,
    },
  ],
  missingTrades: figure % 3,
})

// What the two-step read finds for `window`: the built span, then the rows
// from the later of the window's From and the first built day.
const twoSteps = Effect.fnUntraced(function* (
  window: InventoryWindow,
  today: WibDate
) {
  const span = yield* readBuiltSpan(today)
  const end = span.newest ?? today
  const { from, to } =
    "range" in window
      ? { from: yield* rangeStart(window.range, end), to: end }
      : yield* customWindow(window.from, window.to, span.newest)
  const { earliest } = span
  const first = earliest !== null && earliest > from ? earliest : from
  return {
    from,
    to,
    earliest: earliest ?? undefined,
    ...(yield* readBrokerTotals(BBCA, first, to)),
  }
})

// brokerInventory's answer as rows again.
const oneBatch = Effect.fnUntraced(function* (
  window: InventoryWindow,
  today: WibDate
) {
  const read = yield* brokerInventory(BBCA, window, today)
  const { candles, totals } = read
  return {
    from: read.from,
    to: read.to,
    earliest: read.earliest,
    builtDays: read.days.flatMap((date, at) =>
      read.built[at] === true
        ? [{ day: date, missingTrades: read.missingTrades[at] }]
        : []
    ),
    candles: candles.day.map((at, k) => ({
      day: read.days[at],
      open: candles.open[k],
      high: candles.high[k],
      low: candles.low[k],
      close: candles.close[k],
      volume: candles.volume[k],
      value: candles.value[k],
      trades: candles.trades[k],
    })),
    totals: totals.day.map((at, k) => ({
      day: read.days[at],
      broker: read.brokers[totals.broker[k] ?? -1],
      investorType: totals.investorType[k],
      buyLots: totals.buyLots[k],
      buyValue: totals.buyValue[k],
      sellLots: totals.sellLots[k],
      sellValue: totals.sellValue[k],
      buyFreq: totals.buyFreq[k],
      sellFreq: totals.sellFreq[k],
    })),
  }
})

// The share of days built in a history: none, a few, most weekdays or all.
const SHARES = [0, 3, 70, 100]

describe("the broker inventory read's one trip", () => {
  it.effect("sends the broker totals DB one batch", () => {
    const db = memoryBrokerTotalsDb()
    return Effect.gen(function* () {
      yield* writeBuiltDay(day("2026-11-12"), row(BBCA, 10), 1, BUILT_AT)
      const before = db.batches
      yield* brokerInventory(BBCA, { range: "3M" }, day("2026-11-13"))
      assert.strictEqual(db.batches - before, 1)
    }).pipe(Effect.provide(Layer.merge(db.layer, memoryArchiveDb().layer)))
  })

  it.effect("asks for the corporate actions beside it", () => {
    const totals = memoryBrokerTotalsDb()
    const archive = memoryArchiveDb()
    const log: Array<string> = []
    // `answer`, held for a few turns, as a database across the network does.
    const held = <A, E>(name: string, answer: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        log.push(`${name} asked`)
        for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow
        log.push(`${name} answered`)
        return yield* answer
      })
    const slow = Layer.merge(
      Layer.effect(
        BrokerTotalsDb,
        Effect.map(BrokerTotalsDb, (db) => ({
          batch: (statements) => held("totals", db.batch(statements)),
        }))
      ).pipe(Layer.provide(totals.layer)),
      Layer.effect(
        ArchiveDb,
        Effect.map(ArchiveDb, (db) => ({
          batch: (statements) => held("actions", db.batch(statements)),
        }))
      ).pipe(Layer.provide(archive.layer))
    )
    return Effect.gen(function* () {
      yield* brokerInventory(BBCA, { range: "3M" }, day("2026-11-13"))
      assert.sameMembers(log.slice(0, 2), ["totals asked", "actions asked"])
      assert.lengthOf(log, 4)
    }).pipe(Effect.provide(slow))
  })

  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8])
    it.effect(
      `answers as the two-step read did, over random history ${seed}`,
      () => {
        const db = memoryBrokerTotalsDb()
        const next = random(seed)
        const share = SHARES[seed % SHARES.length] ?? 100
        const length = 120 + next(900)
        const dayAt = (at: number) => shiftDay(day("2024-01-01"), { days: at })
        return Effect.gen(function* () {
          for (let at = 0; at < length; at++) {
            if (next(100) >= share) continue
            const date = yield* dayAt(at)
            const code = next(10) === 0 ? TLKM : BBCA
            yield* writeBuiltDay(date, row(code, at + 1), 1, BUILT_AT)
            // A day rebuilding: its rows are there, its built-days row isn't.
            if (next(20) === 0)
              db.database
                .prepare("DELETE FROM built_days WHERE day = ?")
                .run(date)
          }
          // A month end, where SQLite and shiftDay move back differently, for
          // one today in two.
          const someday = Effect.gen(function* () {
            const date = yield* dayAt(next(length + 60))
            if (next(2) === 0) return date
            const { year, month } = DateTime.toPartsUtc(
              DateTime.makeUnsafe(date)
            )
            return day(
              DateTime.formatIsoDate(
                DateTime.makeUnsafe(Date.UTC(year, month, 0))
              )
            )
          })
          for (let turn = 0; turn < 60; turn++) {
            const today = yield* someday
            const preset = RANGE_PRESETS[turn % 8]
            const [from, to] = [yield* someday, yield* someday].sort()
            const window: InventoryWindow =
              preset === undefined && from !== undefined && to !== undefined
                ? // A From long before To is moved up to 2 years before it.
                  { from: next(2) === 0 ? day("2020-01-31") : from, to }
                : { range: preset ?? "3M" }
            const two = yield* twoSteps(window, today)
            assert.deepStrictEqual(
              yield* oneBatch(window, today),
              {
                ...two,
                builtDays: two.builtDays.map(
                  ({ day: date, missingTrades }) => ({
                    day: date,
                    missingTrades,
                  })
                ),
              },
              JSON.stringify({ seed, today, window })
            )
          }
        }).pipe(Effect.provide(Layer.merge(db.layer, memoryArchiveDb().layer)))
      }
    )
})
