// The inferred broker's rule (GLOSSARY.md, spec apinrdw/kumora#1177): which
// one broker a stock's day of trades points to for a holder's buys, or its
// sells, of that day, or why none is named. Pure: the run that reads both
// and stores the answer is server/inferred-brokers/match-run.ts.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import {
  type BrokerCode,
  SHARES_PER_LOT,
  type RunningTrade,
} from "@workspace/relay"
import { Effect } from "effect"

// What a holder filed for one side of one day, each figure as filed.
export interface FiledSide {
  readonly side: "buy" | "sell"
  readonly transactions: ReadonlyArray<{
    // Null when the ownership change doesn't state it.
    readonly shares: number | null
    readonly price: number | null
  }>
}

// A trade of the stock on the day, with its broker codes.
export interface CodedTrade {
  // Epoch ms; none for a trade a broker codes walk filled in, whose time the
  // day doesn't keep.
  readonly time: number | undefined
  readonly price: number
  readonly lots: number
  readonly board: RunningTrade["board"]
  readonly buyer: BrokerCode
  readonly seller: BrokerCode
}

// One broker's whole regular-board day in the stock, both investor types
// summed, as the broker totals count it.
export interface BrokerDay {
  readonly broker: BrokerCode
  readonly buyLots: number
  readonly buyValue: number
  readonly sellLots: number
  readonly sellValue: number
}

export interface StockDay {
  // In trade number order. Read more than once.
  readonly trades: Iterable<CodedTrade>
  // A broker's whole day can hold trades `trades` lacks: a day moved to R2
  // drops the ones a walk filled in.
  readonly totals: ReadonlyArray<BrokerDay>
}

// The most trades behind a match that are stored, and a page lists. A match had
// 3 to 510 when measured (ADR 0200), but nothing stops one broker making most
// of a day's 1.5 million, for each of the day's holders.
export const TRADES_LISTED = 2_000

// The trades behind a match.
export interface BehindMatch {
  // In order, the first TRADES_LISTED.
  readonly listed: ReadonlyArray<CodedTrade>
  // All of them, and the lots of those past the listed.
  readonly count: number
  readonly restLots: number
}

export type BrokerMatch =
  | {
      readonly outcome: "named"
      readonly broker: BrokerCode
      // Which fit named it.
      readonly fit: "exact" | "price"
      // The broker's lots that side: its whole day's for an exact fit, those
      // of `trades` for a fit by price.
      readonly lots: number
      // The trades behind it: all it made that side for an exact fit, whose
      // filed price may be an average; those at the filed prices for a fit by
      // price.
      readonly trades: BehindMatch
    }
  // Several brokers fit, or one or more could with the trades missing.
  | { readonly outcome: "several" }
  // None does.
  | { readonly outcome: "none" }

// Only the regular board, which the broker totals count.
const MATCHED_BOARD = "RG" satisfies RunningTrade["board"]

// How far a broker's shares may be from the filed ones: one lot.
const SHARES_TOLERANCE = SHARES_PER_LOT

// How far an exact fit's value may be from the filed one, as a share of it.
const VALUE_TOLERANCE = 0.002

// What a side is called in a trade and in a broker's day.
const SIDES = {
  buy: { trader: "buyer", lots: "buyLots", value: "buyValue" },
  sell: { trader: "seller", lots: "sellLots", value: "sellValue" },
} as const satisfies Record<
  FiledSide["side"],
  {
    trader: keyof CodedTrade
    lots: keyof BrokerDay
    value: keyof BrokerDay
  }
>

// The filed shares at each price; none unless every transaction states both,
// as the rest would be matched as if it were the whole.
const filedAt = ({ transactions }: FiledSide) =>
  Effect.sync(() => {
    const at = new Map<number, number>()
    for (const { shares, price } of transactions) {
      if (!shares || !price || shares < 0 || price < 0) return undefined
      at.set(price, (at.get(price) ?? 0) + shares)
    }
    return at.size === 0 ? undefined : at
  })
type FiledAt = ReadonlyMap<number, number>

// A broker whose whole day on the filed side equals the ownership change, and
// its lots that side.
export interface ExactFit {
  readonly broker: BrokerCode
  readonly lots: number
}

// Each broker's whole day on `side`. Shares are whole, so sums of them compare
// exactly where lots' don't.
const wholeDays = (side: FiledSide["side"], totals: StockDay["totals"]) =>
  Effect.sync(() =>
    totals.map((day) => {
      const lots = day[SIDES[side].lots]
      return {
        broker: day.broker,
        lots,
        shares: Math.round(lots * SHARES_PER_LOT),
        value: day[SIDES[side].value],
      }
    })
  )
type WholeDays = Effect.Success<ReturnType<typeof wholeDays>>

// The brokers whose whole day equals the filed side.
const exactFits = (filed: FiledAt, days: WholeDays) =>
  Effect.sync(() => {
    let shares = 0
    let value = 0
    for (const [price, at] of filed) {
      shares += at
      value += at * price
    }
    return days.filter(
      (day) =>
        Math.abs(day.shares - shares) <= SHARES_TOLERANCE &&
        Math.abs(day.value - value) <= value * VALUE_TOLERANCE
    )
  })

// One broker's shares on a side: at each filed price, and at any.
interface Traded {
  all: number
  readonly at: Map<number, number>
}

const tradedBy = (
  filed: FiledAt,
  side: FiledSide["side"],
  trades: StockDay["trades"]
) =>
  Effect.sync(() => {
    const { trader } = SIDES[side]
    const brokers = new Map<BrokerCode, Traded>()
    for (const trade of trades) {
      if (trade.board !== MATCHED_BOARD) continue
      let traded = brokers.get(trade[trader])
      if (traded === undefined) {
        traded = { all: 0, at: new Map() }
        brokers.set(trade[trader], traded)
      }
      const shares = Math.round(trade.lots * SHARES_PER_LOT)
      traded.all += shares
      if (filed.has(trade.price))
        traded.at.set(trade.price, (traded.at.get(trade.price) ?? 0) + shares)
    }
    return brokers
  })

// The shares `traded` lacks to fit by price: none for a broker that traded
// at least the filed shares, less the tolerance, at every filed price, and
// at least one share at a price it never traded at.
const lacking = (filed: FiledAt, traded: Traded | undefined) =>
  Effect.sync(() => {
    let shares = 0
    for (const [price, wanted] of filed) {
      const held = traded?.at.get(price)
      const least = wanted - SHARES_TOLERANCE
      shares +=
        held === undefined ? Math.max(1, least) : Math.max(0, least - held)
    }
    return shares
  })

// The brokers that fit by price, each with its shares at the filed prices, and
// how many more could: one whose whole day holds more shares than its trades
// here may have made up what it lacks in the ones missing.
const priceFits = Effect.fnUntraced(function* (
  filed: FiledAt,
  side: FiledSide["side"],
  trades: StockDay["trades"],
  days: WholeDays
) {
  const brokers = yield* tradedBy(filed, side, trades)
  const wholeDay = new Map(days.map(({ broker, shares }) => [broker, shares]))
  const fits: Array<{ readonly broker: BrokerCode; readonly shares: number }> =
    []
  let couldFit = 0
  for (const broker of new Set([...brokers.keys(), ...wholeDay.keys()])) {
    const traded = brokers.get(broker)
    const lacks = yield* lacking(filed, traded)
    const unseen = (wholeDay.get(broker) ?? 0) - (traded?.all ?? 0)
    if (lacks === 0) {
      let shares = 0
      for (const at of traded?.at.values() ?? []) shares += at
      fits.push({ broker, shares })
    } else if (lacks <= unseen) couldFit++
  }
  return { fits, couldFit }
})

// `broker`'s regular-board trades on `side`, those at the prices `at` holds
// when given.
const tradesOf = (
  trades: StockDay["trades"],
  side: FiledSide["side"],
  broker: BrokerCode,
  at?: FiledAt
) =>
  Effect.sync((): BehindMatch => {
    const { trader } = SIDES[side]
    const listed: Array<CodedTrade> = []
    let count = 0
    let restShares = 0
    for (const trade of trades) {
      if (
        trade.board !== MATCHED_BOARD ||
        trade[trader] !== broker ||
        (at !== undefined && !at.has(trade.price))
      )
        continue
      count++
      if (listed.length < TRADES_LISTED) listed.push(trade)
      else restShares += Math.round(trade.lots * SHARES_PER_LOT)
    }
    return { listed, count, restLots: restShares / SHARES_PER_LOT }
  })

// `filed` named by `fit`, with all its broker traded that side in `trades`,
// those of the day it fits.
export const exactMatch = Effect.fnUntraced(function* (
  { side }: FiledSide,
  { broker, lots }: ExactFit,
  trades: StockDay["trades"]
): Effect.fn.Return<BrokerMatch> {
  return {
    outcome: "named",
    broker,
    fit: "exact",
    lots,
    trades: yield* tradesOf(trades, side, broker),
  }
})

// The one broker whose whole day, two trading days before the filed one, equals
// the ownership change: some ownership changes state the settlement day. Asked
// only when `matchBroker` finds none on the filed day, and by the day's totals
// alone, as nothing weaker names a broker there.
export const earlierDayFit = Effect.fnUntraced(function* (
  filed: FiledSide,
  totals: StockDay["totals"]
): Effect.fn.Return<ExactFit | undefined> {
  const at = yield* filedAt(filed)
  if (at === undefined) return undefined
  const fits = yield* exactFits(at, yield* wholeDays(filed.side, totals))
  return fits.length === 1 ? fits[0] : undefined
})

// The broker `day` points to for `filed`, both of one stock and one day. A
// broker that fits exactly is named before one that fits by price, and several
// that do name none. Where none is seen to fit but one could with the day's
// missing trades, the answer is `several`: `none` would let the earlier day
// name another.
export const matchBroker = Effect.fnUntraced(function* (
  filed: FiledSide,
  { trades, totals }: StockDay
): Effect.fn.Return<BrokerMatch> {
  const at = yield* filedAt(filed)
  if (at === undefined) return { outcome: "none" }
  const days = yield* wholeDays(filed.side, totals)
  const [exact, ...othersExact] = yield* exactFits(at, days)
  if (othersExact.length > 0) return { outcome: "several" }
  if (exact !== undefined) return yield* exactMatch(filed, exact, trades)
  const { fits, couldFit } = yield* priceFits(at, filed.side, trades, days)
  const [fit] = fits
  if (fit === undefined || fits.length + couldFit > 1)
    return { outcome: fits.length + couldFit > 0 ? "several" : "none" }
  return {
    outcome: "named",
    broker: fit.broker,
    fit: "price",
    lots: fit.shares / SHARES_PER_LOT,
    trades: yield* tradesOf(trades, filed.side, fit.broker, at),
  }
})
