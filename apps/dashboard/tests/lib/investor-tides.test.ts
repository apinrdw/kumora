// The period tape's scale, the shares a move counts toward a tide, and the
// panels beside Investor Tides' stocks.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { tideShares } from "@/domain/holdings"
import type { HolderId } from "@/lib/holder-identity"
import {
  brokerTides,
  crossingLines,
  largestMoves,
  type MoveLine,
  type StockTide,
  stakeChanges,
  stripScale,
} from "@/lib/investor-tides"

describe("stripScale", () => {
  it.effect(
    "reaches full length at two and a half times the 80th percentile",
    () =>
      Effect.gen(function* () {
        const values = [...Array.from({ length: 9 }, (_, at) => at + 1), 1_000]
        // The 80th percentile is 9; a 1,000 block deal runs past 22.5.
        assert.strictEqual(yield* stripScale(values), 22.5)
      })
  )

  it.effect("is the largest value when that is lower, and 1 with none", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* stripScale([-4, 2, 3]), 4)
      assert.strictEqual(yield* stripScale([]), 1)
    })
  )
})

describe("tideShares", () => {
  it.effect("counts an Up's or a Down's change, and a Transfer's none", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* tideShares("daily", "up", 20_000, { before: 657, now: 658 }),
        20_000
      )
      assert.strictEqual(
        yield* tideShares("daily", "down", -500, { before: 685, now: 684 }),
        -500
      )
      assert.strictEqual(
        yield* tideShares("daily", "transfer", 0, { before: 922, now: 922 }),
        0
      )
    })
  )

  // AADI in Nov 2026: Adaro Strategic Investments left the ≥1% list from
  // 41.10%; only its stake above 1% surely crossed.
  it.effect("counts a crossing's stake above the threshold only", () =>
    Effect.gen(function* () {
      assert.closeTo(
        yield* tideShares("monthly", "off list", -3_200_142_830, {
          before: 4110,
        }),
        -3_200_142_830 * (1 - 100 / 4110),
        1e-3
      )
      assert.closeTo(
        yield* tideShares("daily", "new", 1_000, { now: 1000 }),
        500,
        1e-9
      )
      assert.strictEqual(
        yield* tideShares("daily", "new", 1_000, { before: 600 }),
        0
      )
    })
  )
})

const move = (
  name: string,
  rest: Partial<MoveLine> & Pick<MoveLine, "move">
): MoveLine => ({
  code: StockCode.make("ENRG"),
  issuerName: "ENRG TBK",
  holder: `${name}#1` as HolderId,
  name,
  aliases: [],
  renamedFrom: undefined,
  through: [],
  shareChange: undefined,
  stake: {},
  percentageChange: undefined,
  transfer: undefined,
  trend: [],
  value: undefined,
  ...rest,
})

const stock = (lines: ReadonlyArray<MoveLine>): StockTide => ({
  code: StockCode.make("ENRG"),
  issuerName: "ENRG TBK",
  lines,
  tide: undefined,
  untided: undefined,
  uncounted: undefined,
  crossings: { in: 0, out: 0 },
})

const ZP = BrokerCode.make("ZP")
const YU = BrokerCode.make("YU")

const STOCKS = [
  stock([
    move("UP", {
      move: "up",
      through: [ZP, YU],
      value: 30,
      stake: { before: 600, now: 620 },
      percentageChange: 20,
    }),
    move("DOWN", {
      move: "down",
      through: [YU],
      value: -50,
      stake: { before: 700, now: 650 },
      percentageChange: -50,
    }),
  ]),
  stock([
    move("OFF", { move: "off list", through: ["custodian"] }),
    move("NEW", { move: "new", through: [ZP], value: 10, stake: { now: 900 } }),
    move("SAME", {
      move: "up",
      through: [ZP],
      value: 5,
      stake: { before: 800, now: 800 },
      percentageChange: 0,
    }),
  ]),
]

const names = (lines: ReadonlyArray<MoveLine>) => lines.map(({ name }) => name)

describe("Investor Tides' panels", () => {
  it.effect("ranks the valued moves by size either way, to a limit", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(names(yield* largestMoves(STOCKS, 10)), [
        "DOWN",
        "UP",
        "NEW",
        "SAME",
      ])
      assert.deepStrictEqual(names(yield* largestMoves(STOCKS, 2)), [
        "DOWN",
        "UP",
      ])
    })
  )

  it.effect("counts a move's whole value toward its first broker", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* brokerTides(STOCKS, 10), [
        { broker: YU, value: -50, moves: 1 },
        { broker: ZP, value: 45, moves: 3 },
      ])
      assert.deepStrictEqual(yield* brokerTides(STOCKS, 1), [
        { broker: YU, value: -50, moves: 1 },
      ])
    })
  )

  it.effect("ranks the stakes that changed by their change in percent", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(names(yield* stakeChanges(STOCKS, 10)), [
        "DOWN",
        "UP",
      ])
    })
  )

  it.effect(
    "lists the crossings, largest value first, unvalued last, to a limit",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(names(yield* crossingLines(STOCKS, 10)), [
          "NEW",
          "OFF",
        ])
        assert.deepStrictEqual(names(yield* crossingLines(STOCKS, 1)), ["NEW"])
      })
  )
})
