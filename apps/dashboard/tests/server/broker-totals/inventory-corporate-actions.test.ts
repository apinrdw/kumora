// Spec apinrdw/kumora#1113, "Seam 1: the Broker inventory read": a range
// read adjusted to today's basis by the code's applied corporate actions,
// over the memory D1 fakes.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Layer, Schema } from "effect"

import { writeBuiltDay, type DayBuild } from "@/server/broker-totals/db"
import {
  BrokerInventoryRead,
  brokerInventory,
} from "@/server/broker-totals/inventory"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import {
  seedCorporateActions,
  type SeededCorporateAction,
} from "../corporate-actions/seed-corporate-actions.ts"
import { memoryBrokerTotalsDb } from "./memory-broker-totals-db.ts"

const RMKE = StockCode.make("RMKE")
const BUILT_AT = DateTime.makeUnsafe("2026-07-31T10:00:00Z")
const day = (date: string) => WibDate.make(date)

// One day of RMKE around `close`: YP [D] buys 400 lots from AK [F].
const session = (close: number, lots = 400): DayBuild => ({
  totals: [
    {
      code: RMKE,
      broker: BrokerCode.make("AK"),
      investorType: "F",
      buyLots: 0,
      buyValue: 0,
      sellLots: lots,
      sellValue: lots * 100 * close,
      buyFreq: 0,
      sellFreq: 40,
    },
    {
      code: RMKE,
      broker: BrokerCode.make("YP"),
      investorType: "D",
      buyLots: lots,
      buyValue: lots * 100 * close,
      sellLots: 0,
      sellValue: 0,
      buyFreq: 25,
      sellFreq: 0,
    },
  ],
  candles: [
    {
      code: RMKE,
      open: close - 20,
      high: close + 20,
      low: close - 30,
      close,
      volume: lots,
      value: lots * 100 * close,
      trades: 65,
    },
  ],
  missingTrades: 0,
})

// Prices and lots to 6 places, so a factor's binary rounding reads as the
// figure a trader sees.
const near = (column: ReadonlyArray<number>) =>
  column.map((figure) => Math.round(figure * 1e6) / 1e6)

// RMKE's read of `range` as of `today`, with `days` built and `actions`
// stored.
const adjustedRead = (
  days: Readonly<Record<string, DayBuild>>,
  actions: ReadonlyArray<SeededCorporateAction>,
  window: { from: string; to: string },
  today: string
) => {
  const totals = memoryBrokerTotalsDb()
  const archive = memoryArchiveDb()
  seedCorporateActions(archive, actions)
  return Effect.gen(function* () {
    yield* Effect.forEach(Object.entries(days), ([date, build]) =>
      writeBuiltDay(day(date), build, 1, BUILT_AT)
    )
    const read = yield* brokerInventory(
      RMKE,
      { from: day(window.from), to: day(window.to) },
      day(today)
    )
    assert.isTrue(Schema.is(BrokerInventoryRead)(read))
    return read
  }).pipe(Effect.provide(Layer.merge(totals.layer, archive.layer)))
}

// RMKE's 1:5 split, ex 2026-07-17: IDX's previous close was 2,480 ÷ 5.
const RMKE_SPLIT: SeededCorporateAction = {
  code: "RMKE",
  kind: "split",
  exDate: "2026-07-17",
  oldShares: 1,
  newShares: 5,
  status: "applied",
  factor: 0.2,
}

describe("the broker inventory read, adjusted for corporate actions", () => {
  it.effect(
    "divides prices before a split by its ratio and multiplies lots by it",
    () =>
      Effect.gen(function* () {
        const read = yield* adjustedRead(
          {
            "2026-07-16": session(2_480),
            "2026-07-17": session(500, 2_000),
          },
          [RMKE_SPLIT],
          { from: "2026-07-16", to: "2026-07-17" },
          "2026-07-20"
        )
        assert.deepStrictEqual(near(read.candles.open), [492, 480])
        assert.deepStrictEqual(near(read.candles.high), [500, 520])
        assert.deepStrictEqual(near(read.candles.low), [490, 470])
        assert.deepStrictEqual(near(read.candles.close), [496, 500])
        assert.deepStrictEqual(near(read.candles.volume), [2_000, 2_000])
        // Rupiah value and trades are what the exchange recorded.
        assert.deepStrictEqual(read.candles.value, [99_200_000, 100_000_000])
        assert.deepStrictEqual(read.candles.trades, [65, 65])
        assert.deepStrictEqual(near(read.totals.buyLots), [0, 2_000, 0, 2_000])
        assert.deepStrictEqual(near(read.totals.sellLots), [2_000, 0, 2_000, 0])
        assert.deepStrictEqual(
          read.totals.buyValue,
          [0, 99_200_000, 0, 100_000_000]
        )
        assert.deepStrictEqual(read.totals.buyFreq, [0, 25, 0, 25])
        assert.deepStrictEqual(read.totals.sellFreq, [40, 0, 40, 0])
        // A split's averages follow from value over its adjusted lots.
        assert.deepStrictEqual(read.averageFactor, [1, 1])
        assert.deepStrictEqual(read.exDates, [
          {
            day: day("2026-07-17"),
            kind: "split",
            oldShares: 1,
            newShares: 5,
            state: "adjusted",
          },
        ])
      })
  )

  it.effect("multiplies prices before a reverse split and divides lots", () =>
    Effect.gen(function* () {
      const read = yield* adjustedRead(
        {
          "2026-07-16": session(100, 3_000),
          "2026-07-17": session(150, 2_000),
        },
        [
          {
            code: "RMKE",
            kind: "reverse_split",
            exDate: "2026-07-17",
            oldShares: 3,
            newShares: 2,
            status: "applied",
            factor: 1.5,
          },
        ],
        { from: "2026-07-16", to: "2026-07-17" },
        "2026-07-20"
      )
      assert.deepStrictEqual(near(read.candles.close), [150, 150])
      assert.deepStrictEqual(near(read.candles.volume), [2_000, 2_000])
      assert.deepStrictEqual(near(read.totals.buyLots), [0, 2_000, 0, 2_000])
      assert.deepStrictEqual(read.candles.value, [30_000_000, 30_000_000])
      assert.deepStrictEqual(
        read.exDates.map(({ kind, state }) => [kind, state]),
        [["reverse_split", "adjusted"]]
      )
    })
  )

  it.effect(
    "counts bonus shares on top of the old ones, from the ex-date and not the payout day",
    () =>
      Effect.gen(function* () {
        // SPMA's 100:30, whose previous close IDX set at 171 for 222.
        const read = yield* adjustedRead(
          {
            "2026-07-08": session(222, 1_000),
            "2026-07-09": session(171, 1_300),
            "2026-07-30": session(175, 1_300),
          },
          [
            {
              code: "RMKE",
              kind: "bonus",
              exDate: "2026-07-09",
              paidOn: "2026-07-30",
              oldShares: 100,
              newShares: 30,
              status: "applied",
              factor: 1 / 1.3,
            },
          ],
          { from: "2026-07-08", to: "2026-07-30" },
          "2026-07-31"
        )
        assert.deepStrictEqual(near(read.candles.close), [170.769231, 171, 175])
        assert.deepStrictEqual(near(read.candles.volume), [1_300, 1_300, 1_300])
        assert.deepStrictEqual([...new Set(read.averageFactor)], [1])
        assert.deepStrictEqual(read.exDates, [
          {
            day: day("2026-07-09"),
            kind: "bonus",
            oldShares: 100,
            newShares: 30,
            state: "adjusted",
          },
        ])
      })
  )

  // Calibration: a rights issue that scaled lots, as a split does, fails.
  it.effect(
    "scales prices and averages before an in-the-money rights issue, never lots",
    () =>
      Effect.gen(function* () {
        // BMAS's 655:104 at 350, ex 2026-11-24, cum close 428: TERP 417.31,
        // which IDX rounded to a previous close of 418.
        const read = yield* adjustedRead(
          {
            "2026-11-23": session(428),
            "2026-11-24": session(418),
          },
          [
            {
              code: "RMKE",
              kind: "rights_issue",
              exDate: "2026-11-24",
              oldShares: 655,
              newShares: 104,
              exercisePrice: 350,
              status: "applied",
              factor: 0.9750286284215581,
            },
          ],
          { from: "2026-11-23", to: "2026-11-24" },
          "2026-11-25"
        )
        assert.deepStrictEqual(near(read.candles.close), [417.312253, 418])
        assert.deepStrictEqual(near(read.candles.high), [436.812826, 438])
        assert.deepStrictEqual(read.candles.volume, [400, 400])
        assert.deepStrictEqual(read.totals.buyLots, [0, 400, 0, 400])
        assert.deepStrictEqual(read.totals.sellLots, [400, 0, 400, 0])
        assert.deepStrictEqual(
          read.totals.buyValue,
          [0, 17_120_000, 0, 16_720_000]
        )
        // Avg buy before the ex-date: 17,120,000 × factor ÷ 40,000 shares.
        assert.deepStrictEqual(near(read.averageFactor), [0.975029, 1])
        assert.deepStrictEqual(read.exDates, [
          {
            day: day("2026-11-24"),
            kind: "rights_issue",
            oldShares: 655,
            newShares: 104,
            state: "adjusted",
          },
        ])
      })
  )

  it.effect(
    "leaves every figure of an out-of-the-money rights issue alone, and marks it",
    () =>
      Effect.gen(function* () {
        // BAJA's 2:1 at 500, ex 2026-09-28, over a cum close of 334.
        const read = yield* adjustedRead(
          {
            "2026-09-25": session(334),
            "2026-09-28": session(334),
          },
          [
            {
              code: "RMKE",
              kind: "rights_issue",
              exDate: "2026-09-28",
              oldShares: 2,
              newShares: 1,
              exercisePrice: 500,
              status: "applied",
              factor: 1,
            },
          ],
          { from: "2026-09-25", to: "2026-09-28" },
          "2026-09-29"
        )
        assert.deepStrictEqual(read.candles.close, [334, 334])
        assert.deepStrictEqual(read.totals.buyLots, [0, 400, 0, 400])
        assert.deepStrictEqual(read.averageFactor, [1, 1])
        assert.deepStrictEqual(
          read.exDates.map(({ state }) => state),
          ["unadjusted"]
        )
      })
  )

  it.effect(
    "multiplies the factors of a stack of actions, each day by the ones after it",
    () =>
      Effect.gen(function* () {
        const read = yield* adjustedRead(
          {
            "2026-07-16": session(2_480),
            "2026-07-17": session(500, 2_000),
            "2026-11-23": session(428),
            "2026-11-24": session(418),
          },
          [
            RMKE_SPLIT,
            {
              code: "RMKE",
              kind: "rights_issue",
              exDate: "2026-11-24",
              oldShares: 655,
              newShares: 104,
              exercisePrice: 350,
              status: "applied",
              factor: 0.9750286284215581,
            },
          ],
          { from: "2026-07-16", to: "2026-11-24" },
          "2026-11-25"
        )
        const closes = new Map(
          read.candles.day.map((k, at) => [
            read.days[k],
            near([read.candles.close[at] ?? 0])[0],
          ])
        )
        // 2,480 × 0.2 × 0.975…, 500 × 0.975…, 428 × 0.975…, 418.
        assert.deepStrictEqual(
          [...closes],
          [
            ["2026-07-16", 483.6142],
            ["2026-07-17", 487.514314],
            ["2026-11-23", 417.312253],
            ["2026-11-24", 418],
          ]
        )
        assert.deepStrictEqual(
          near(read.candles.volume),
          [2_000, 2_000, 400, 400]
        )
        const factorOn = (date: string) =>
          near([read.averageFactor[read.days.indexOf(day(date))] ?? 0])[0]
        assert.strictEqual(factorOn("2026-07-16"), 0.975029)
        assert.strictEqual(factorOn("2026-11-24"), 1)
        assert.deepStrictEqual(
          read.exDates.map(({ day: exDate }) => exDate),
          [day("2026-07-17"), day("2026-11-24")]
        )
      })
  )

  // Calibration: a range on its newest day's basis, not today's, fails.
  it.effect(
    "puts a range on today's basis, adjusting it for a split after its last day",
    () =>
      Effect.gen(function* () {
        const read = yield* adjustedRead(
          {
            "2026-07-15": session(2_460),
            "2026-07-16": session(2_480),
            "2026-07-17": session(500, 2_000),
          },
          [RMKE_SPLIT],
          { from: "2026-07-15", to: "2026-07-16" },
          "2026-07-20"
        )
        assert.strictEqual(read.to, "2026-07-16")
        assert.deepStrictEqual(near(read.candles.close), [492, 496])
        assert.deepStrictEqual(near(read.totals.buyLots), [0, 2_000, 0, 2_000])
        // Its ex-date is past the range, so nothing is marked.
        assert.deepStrictEqual(read.exDates, [])
      })
  )

  it.effect("applies no action whose ex-date is after today", () =>
    Effect.gen(function* () {
      const read = yield* adjustedRead(
        { "2026-07-15": session(2_460), "2026-07-16": session(2_480) },
        [RMKE_SPLIT],
        { from: "2026-07-15", to: "2026-07-16" },
        "2026-07-16"
      )
      assert.deepStrictEqual(read.candles.close, [2_460, 2_480])
      assert.deepStrictEqual(read.totals.buyLots, [0, 400, 0, 400])
    })
  )

  it.effect("applies nothing for a held split and marks it held", () =>
    Effect.gen(function* () {
      const read = yield* adjustedRead(
        { "2026-07-16": session(2_480), "2026-07-17": session(500, 2_000) },
        [{ ...RMKE_SPLIT, status: "held", factor: undefined }],
        { from: "2026-07-16", to: "2026-07-17" },
        "2026-07-20"
      )
      assert.deepStrictEqual(read.candles.close, [2_480, 500])
      assert.deepStrictEqual(read.totals.buyLots, [0, 400, 0, 2_000])
      assert.deepStrictEqual(read.averageFactor, [1, 1])
      assert.deepStrictEqual(read.exDates, [
        {
          day: day("2026-07-17"),
          kind: "split",
          oldShares: 1,
          newShares: 5,
          state: "held",
        },
      ])
    })
  )

  it.effect("applies and marks nothing for a dismissed split", () =>
    Effect.gen(function* () {
      const read = yield* adjustedRead(
        { "2026-07-16": session(2_480), "2026-07-17": session(500, 2_000) },
        [{ ...RMKE_SPLIT, status: "dismissed" }],
        { from: "2026-07-16", to: "2026-07-17" },
        "2026-07-20"
      )
      assert.deepStrictEqual(read.candles.close, [2_480, 500])
      assert.deepStrictEqual(read.totals.buyLots, [0, 400, 0, 2_000])
      assert.deepStrictEqual(read.exDates, [])
    })
  )

  it.effect("adjusts only the code the action is of", () =>
    Effect.gen(function* () {
      const read = yield* adjustedRead(
        { "2026-07-16": session(2_480), "2026-07-17": session(500, 2_000) },
        [{ ...RMKE_SPLIT, code: "BBCA" }],
        { from: "2026-07-16", to: "2026-07-17" },
        "2026-07-20"
      )
      assert.deepStrictEqual(read.candles.close, [2_480, 500])
      assert.deepStrictEqual(read.exDates, [])
    })
  )
})
