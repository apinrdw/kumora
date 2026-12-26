// Spec apinrdw/kumora#1177, "The rule": which broker a stock's day of trades
// points to for an ownership change's buys or sells of the day, or why none.
import { assert, describe, it } from "@effect/vitest"
import { BrokerCode, SHARES_PER_LOT } from "@workspace/relay"
import { Effect } from "effect"

import {
  type BrokerDay,
  type CodedTrade,
  earlierDayFit,
  type FiledSide,
  matchBroker,
} from "@/domain/inferred-broker"

type Row = readonly [
  buyer: string,
  seller: string,
  price: number,
  lots: number,
  board?: CodedTrade["board"],
]

// The day's trades, a second apart.
const tradesOf = (rows: ReadonlyArray<Row>) =>
  rows.map(([buyer, seller, price, lots, board = "RG"], index): CodedTrade => ({
    time: index * 1_000,
    price,
    lots,
    board,
    buyer: BrokerCode.make(buyer),
    seller: BrokerCode.make(seller),
  }))

// Each broker's whole regular-board day, as the broker totals count it.
const totalsOf = (trades: ReadonlyArray<CodedTrade>) => {
  const days = new Map<
    string,
    { -readonly [K in keyof BrokerDay]: BrokerDay[K] }
  >()
  const dayOf = (broker: BrokerCode) => {
    const day = days.get(broker) ?? {
      broker,
      buyLots: 0,
      buyValue: 0,
      sellLots: 0,
      sellValue: 0,
    }
    days.set(broker, day)
    return day
  }
  for (const { price, lots, board, buyer, seller } of trades) {
    if (board !== "RG") continue
    const value = price * lots * SHARES_PER_LOT
    dayOf(buyer).buyLots += lots
    dayOf(buyer).buyValue += value
    dayOf(seller).sellLots += lots
    dayOf(seller).sellValue += value
  }
  return [...days.values()]
}

const filed = (
  side: FiledSide["side"],
  ...lines: ReadonlyArray<readonly [lots: number | null, price: number | null]>
): FiledSide => ({
  side,
  transactions: lines.map(([lots, price]) => ({
    shares: lots === null ? null : lots * SHARES_PER_LOT,
    price,
  })),
})

// What the rule says of `side`, as `XX exact 10: 10@1000` for a named one,
// `whole` the day's trades when it holds more than `rows`.
const said = Effect.fnUntraced(function* (
  side: FiledSide,
  rows: ReadonlyArray<Row>,
  whole: ReadonlyArray<Row> = rows
) {
  const match = yield* matchBroker(side, {
    trades: tradesOf(rows),
    totals: totalsOf(tradesOf(whole)),
  })
  return match.outcome === "named"
    ? `${match.broker} ${match.fit} ${match.lots}: ${match.trades.listed.map(({ lots, price }) => `${lots}@${price}`).join(" ")}`
    : match.outcome
})

const says = (
  name: string,
  side: FiledSide,
  rows: ReadonlyArray<Row>,
  expected: string,
  whole?: ReadonlyArray<Row>
) =>
  it.effect(name, () =>
    Effect.map(said(side, rows, whole), (answer) =>
      assert.strictEqual(answer, expected)
    )
  )

describe("an exact fit", () => {
  says(
    "names the one broker whose whole day equals the ownership change, with all its trades that side",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 60],
      ["BB", "AA", 1_000, 500],
      ["AA", "CC", 1_000, 40],
    ],
    "AA exact 100: 60@1000 40@1000"
  )
  says(
    "names a seller by its sells",
    filed("sell", [100, 1_000]),
    [
      ["CC", "AA", 1_000, 100],
      ["AA", "BB", 1_000, 500],
    ],
    "AA exact 100: 100@1000"
  )
  says(
    "takes a day one lot off",
    filed("buy", [1_000, 1_000]),
    [
      ["AA", "CC", 1_000, 1_001],
      ["BB", "CC", 1_000, 5_000],
    ],
    "AA exact 1001: 1001@1000"
  )
  says(
    "leaves a day two lots off to the fit by price, where two fit",
    filed("buy", [1_000, 1_000]),
    [
      ["AA", "CC", 1_000, 1_002],
      ["BB", "CC", 1_000, 5_000],
    ],
    "several"
  )
  says(
    "takes an averaged price no trade was made at",
    filed("buy", [100, 1_002.5]),
    [
      ["AA", "CC", 1_000, 50],
      ["AA", "CC", 1_005, 50],
      ["BB", "CC", 1_000, 5_000],
    ],
    "AA exact 100: 50@1000 50@1005"
  )
  says(
    "takes a value 0.2% off",
    filed("buy", [100, 10_000]),
    [["AA", "CC", 10_020, 100]],
    "AA exact 100: 100@10020"
  )
  says(
    "refuses a value further off",
    filed("buy", [100, 10_000]),
    [["AA", "CC", 10_025, 100]],
    "none"
  )
  says(
    "stands before another broker's fit by price",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 100],
      ["BB", "CC", 1_000, 200],
      ["DD", "CC", 1_000, 200],
    ],
    "AA exact 100: 100@1000"
  )
  says(
    "by two brokers at an averaged price names neither",
    filed("buy", [100, 1_002.5]),
    [
      ["AA", "CC", 1_000, 50],
      ["AA", "CC", 1_005, 50],
      ["BB", "CC", 1_000, 50],
      ["BB", "CC", 1_005, 50],
    ],
    "several"
  )
  says(
    "by two brokers names neither, though one alone fits by price",
    filed("buy", [100, 200]),
    [
      ["AA", "CC", 200, 100],
      ["BB", "CC", 199, 50],
      ["BB", "CC", 201, 50],
    ],
    "several"
  )
})

describe("a fit by price", () => {
  says(
    "names the one broker with the filed lots at the filed price, with its trades there",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 150],
      ["AA", "CC", 1_005, 30],
      ["BB", "CC", 1_005, 900],
      ["BB", "CC", 1_000, 98],
    ],
    "AA price 150: 150@1000"
  )
  says(
    "takes a broker one lot short, and so names neither of two",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 150],
      ["BB", "CC", 1_005, 900],
      ["BB", "CC", 1_000, 99],
    ],
    "several"
  )
  says(
    "asks for the filed lots at every price of several",
    filed("sell", [100, 1_000], [40, 1_005], [20, 1_000]),
    [
      ["CC", "AA", 1_000, 130],
      ["CC", "AA", 1_005, 40],
      ["CC", "BB", 1_000, 5_000],
      ["CC", "BB", 1_005, 38],
    ],
    "AA price 170: 130@1000 40@1005"
  )
  says(
    "refuses a broker that never traded at a filed price, however few its lots",
    filed("buy", [100, 1_000], [1, 1_005]),
    [["AA", "CC", 1_000, 500]],
    "none"
  )
  says(
    "refuses enough lots at other prices",
    filed("buy", [100, 1_000]),
    [["AA", "CC", 1_005, 500]],
    "none"
  )
})

describe("the day two trading days earlier", () => {
  const fitsEarlier = (
    name: string,
    side: FiledSide,
    rows: ReadonlyArray<Row>,
    expected: { readonly broker: string; readonly lots: number } | undefined
  ) =>
    it.effect(name, () =>
      Effect.map(earlierDayFit(side, totalsOf(tradesOf(rows))), (fit) =>
        assert.deepStrictEqual(
          fit && { broker: fit.broker, lots: fit.lots },
          expected
        )
      )
    )
  fitsEarlier(
    "names the one broker whose whole day equals the ownership change",
    filed("sell", [100, 1_000]),
    [
      ["CC", "AA", 1_000, 100],
      ["AA", "BB", 1_000, 500],
    ],
    { broker: "AA", lots: 100 }
  )
  fitsEarlier(
    "names no one by a fit by price",
    filed("buy", [100, 1_000]),
    [["AA", "CC", 1_000, 150]],
    undefined
  )
  fitsEarlier(
    "names neither of two exact fits",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 100],
      ["BB", "CC", 1_000, 100],
    ],
    undefined
  )
  fitsEarlier(
    "names no one when a transaction has no price",
    filed("buy", [100, 1_000], [50, null]),
    [["AA", "CC", 1_000, 100]],
    undefined
  )
})

describe("the regular board", () => {
  says(
    "alone is matched: negotiated and cash trades name no one",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 100, "NG"],
      ["BB", "CC", 1_000, 100, "TN"],
    ],
    "none"
  )
  says(
    "alone is listed behind a match",
    filed("buy", [100, 1_000]),
    [
      ["AA", "CC", 1_000, 100, "NG"],
      ["AA", "CC", 1_000, 100],
    ],
    "AA exact 100: 100@1000"
  )
})

describe("an ownership change that states part of its figures", () => {
  const rows: ReadonlyArray<Row> = [["AA", "CC", 1_000, 100]]
  says(
    "names no one when a transaction has no price",
    filed("buy", [100, 1_000], [50, null]),
    rows,
    "none"
  )
  says(
    "names no one when a transaction has no shares",
    filed("buy", [100, 1_000], [null, 1_000]),
    rows,
    "none"
  )
})

describe("a day whose trades lack some the broker totals count", () => {
  const seen: ReadonlyArray<Row> = [
    ["AA", "CC", 1_000, 150],
    ["BB", "CC", 1_000, 90],
  ]
  says(
    "still fits exactly by the whole day",
    filed("buy", [200, 1_000]),
    seen,
    "AA exact 200: 150@1000",
    [...seen, ["AA", "CC", 1_000, 50]]
  )
  says(
    "names no one when a second broker may have made up the lots it lacks",
    filed("buy", [100, 1_000]),
    seen,
    "several",
    [...seen, ["BB", "CC", 1_005, 9]]
  )
  says(
    "names the one that fits when no other could have",
    filed("buy", [100, 1_000]),
    seen,
    "AA price 150: 150@1000",
    [...seen, ["BB", "CC", 1_005, 8]]
  )
  // 95 of AA's 100 lots at 200 are seen.
  const short: ReadonlyArray<Row> = [
    ["AA", "CC", 200, 95],
    ["AA", "CC", 205, 60],
  ]
  says(
    "names no one, and says one may fit, when the lots it lacks may be the missing ones",
    filed("buy", [100, 200]),
    short,
    "several",
    [...short, ["AA", "CC", 200, 5]]
  )
  says(
    "says none fits when the missing lots are too few to make up any broker's",
    filed("buy", [100, 200]),
    short,
    "none",
    [...short, ["AA", "CC", 200, 3]]
  )
  const pair: ReadonlyArray<Row> = [
    ["AA", "CC", 200, 150],
    ["BB", "CC", 200, 150],
  ]
  says(
    "says several may fit when each lacks only missing lots",
    filed("buy", [100, 100]),
    pair,
    "several",
    [...pair, ["AA", "CC", 100, 100], ["BB", "CC", 100, 100]]
  )
})
