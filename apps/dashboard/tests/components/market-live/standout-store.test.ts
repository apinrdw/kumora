import {
  STANDOUT_LEVELS,
  StockCode,
  TradeNumber,
  type StandoutLevel,
  type StandoutSweep,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { expect, test } from "vitest"

import { makeStandoutStore } from "@/components/market-live/standout-store"

// A standout sweep of UNTR at `level`, its first trade `firstTrade`, that
// many seconds into the day: a later trade is a newer row.
const standout = (firstTrade: number, level: StandoutLevel): StandoutSweep => ({
  code: StockCode.make("UNTR"),
  level,
  sweep: {
    side: "buy",
    firstTrade: TradeNumber.make(String(firstTrade)),
    time: DateTime.makeUnsafe(
      Date.parse("2026-11-09T09:00:00+07:00") + firstTrade * 1000
    ),
    first: 1_000,
    last: 1_000,
    lots: 100,
    value: 10_000_000,
    trades: 3,
  },
})

test("the rows held up to a level are those the levels at or under it show together", () => {
  const store = Effect.runSync(makeStandoutStore)
  // 300 old 1% rows, then 900 at 5% and 400 at 10%: the 5% list keeps only
  // its newest 500, so no single level's list holds all the rows up to 5%.
  const day = Array.from({ length: 1_600 }, (_, index) =>
    standout(index + 1, index < 300 ? 1 : index < 1_200 ? 5 : 10)
  )
  store.apply({
    _tag: "Delta",
    at: DateTime.makeUnsafe("2026-11-09T09:30:00+07:00"),
    tape: [],
    candles: [],
    standoutSweeps: day,
  })
  const trades = (rows: ReadonlyArray<StandoutSweep>) =>
    rows.map((row) => Number(row.sweep.firstTrade))
  for (const level of STANDOUT_LEVELS) {
    const together = new Set(
      STANDOUT_LEVELS.filter((under) => under <= level).flatMap((under) =>
        trades(store.shown(under))
      )
    )
    expect(trades(store.heldUpTo(level))).toStrictEqual(
      [...together].sort((a, b) => b - a)
    )
    expect(store.heldUpTo(level)).toBe(store.heldUpTo(level))
  }
  expect(store.heldUpTo(5)).toHaveLength(800)
  expect(store.shown(5)).toHaveLength(500)
})
