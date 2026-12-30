// A stock split on the first above-5% list with the new shares, through the
// real derivation and reads over memory D1s: no page may show it as buying.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer } from "effect"

import { writeBuiltDay } from "@/server/broker-totals/db"
import { deriveMoveDay } from "@/server/holdings/above-5-moves"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorTidesRead } from "@/server/holdings/investor-tides"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "./memory-holdings-db.ts"

const DAYS = ["2026-12-30", "2027-01-04"] as const
const SPLIT = StockCode.make("PKPK")
const OTHER = StockCode.make("AAAA")

const candle = (code: StockCode, close: number) => ({
  code,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
  value: 1,
  trades: 1,
})

// SPLIT splits 1:10 between the two lists, INDUK UTAMA in one block and BUDI
// SANTOSO in two. OTHER doesn't: CAHAYA MURNI buys 2,000,000 of its shares.
const holdings = () => {
  const db = memoryHoldingsDb()
  const day = db.database.prepare(
    "INSERT INTO above_5_day VALUES (?, 'sha', 1, '2027-01-05T00:00:00Z')"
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
  for (const [date, times, bought] of [
    [DAYS[0], 1, 0],
    [DAYS[1], 10, 2_000_000],
  ] as const) {
    day.run(date)
    hold(date, SPLIT, 1, "INDUK UTAMA", 600_000_000 * times, 5000)
    hold(date, SPLIT, 2, "BUDI SANTOSO", 84_000_000 * times, 700)
    hold(date, SPLIT, 3, "BUDI SANTOSO", 72_000_000 * times, 600)
    hold(
      date,
      OTHER,
      1,
      "CAHAYA MURNI",
      600_000_000 + bought,
      6000 + bought / 100_000
    )
  }
  return db
}

const world = Effect.gen(function* () {
  const db = holdings()
  const totals = memoryBrokerTotalsDb()
  for (const day of DAYS)
    yield* writeBuiltDay(
      WibDate.make(day),
      {
        totals: [],
        candles: [candle(SPLIT, 500), candle(OTHER, 1_000)],
        missingTrades: 0,
      },
      1,
      DateTime.makeUnsafe("2027-01-04T10:00:00Z")
    ).pipe(Effect.provide(totals.layer))
  const layer = Layer.mergeAll(db.layer, totals.layer, memoryArchiveDb().layer)
  for (const day of DAYS)
    yield* deriveMoveDay(WibDate.make(day)).pipe(Effect.provide(layer))
  return layer
})

describe("a stock split between two above-5% lists", () => {
  it.effect("is no move in Investor Tides, whose tide is the real moves", () =>
    Effect.gen(function* () {
      const layer = yield* world
      const read = yield* investorTidesRead({ kind: "daily" }).pipe(
        Effect.provide(layer)
      )
      assert.deepStrictEqual(
        read.lines.map(({ code, name, move, shareChange }) => [
          code,
          name,
          move,
          shareChange,
        ]),
        [[OTHER, "CAHAYA MURNI", "up", 2_000_000]]
      )
      assert.deepStrictEqual(read.strip.at(-1)?.tide, {
        in: 2_000_000 * 1_000,
        out: 0,
      })
    })
  )

  it.effect("marks no holder on Investor Harbor, of one block or two", () =>
    Effect.gen(function* () {
      const layer = yield* world
      const read = yield* investorHarborRead(
        { focus: { kind: "stock", code: SPLIT } },
        WibDate.make(DAYS[1])
      ).pipe(Effect.provide(layer))
      assert.deepStrictEqual(
        new Map(
          read.links.map(({ name, shares, move }) => [name, [shares, move]])
        ),
        new Map([
          ["INDUK UTAMA", [6_000_000_000, undefined]],
          ["BUDI SANTOSO", [1_560_000_000, undefined]],
        ])
      )
    })
  )
})
