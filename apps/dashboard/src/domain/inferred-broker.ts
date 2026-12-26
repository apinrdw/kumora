// The inferred broker's rule (GLOSSARY.md, spec apinrdw/kumora#1177): which
// one broker a stock's day of trades points to for a holder's buys, or its
// sells, of that day, or why none is named. Pure: the run that reads both
// and stores the answer is server/inferred-brokers/match-run.ts.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0201-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import { SHARES_PER_LOT, type RunningTrade } from "@workspace/relay"
import { Effect } from "effect"

// What a holder filed for one side of one day, each figure as filed.
export interface FiledSide {
  readonly side: "buy" | "sell"
  readonly transactions: ReadonlyArray<{
    // Null when the filing doesn't state it.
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
  readonly buyer: string
  readonly seller: string
}

// One broker's whole regular-board day in the stock, both investor types
// summed, as the broker totals count it.
export interface BrokerDay {
  readonly broker: string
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

export type BrokerMatch =
  | {
      readonly outcome: "named"
      readonly broker: string
      // Which fit named it.
      readonly fit: "exact" | "price"
      // The broker's lots that side: its whole day's for an exact fit, those
      // of `trades` for a fit by price.
      readonly lots: number
      // The trades behind it, in order: all it made that side for an exact
      // fit, whose filed price may be an average; those at the filed prices
      // for a fit by price.
      readonly trades: ReadonlyArray<CodedTrade>
    }
  // Several brokers fit.
  | { readonly outcome: "several" }
  // None does.
  | { readonly outcome: "none" }

// Only the regular board, which the broker totals count.
const MATCHED_BOARD = "RG" satisfies RunningTrade["board"]

// How far a broker's shares may be from the filed ones: one lot.
const SHARES_TOLERANCE = SHARES_PER_LOT

// How far an exact fit's value may be from the filed one, as a share of it.
const VALUE_TOLERANCE = 0.002

// Shares are whole, so sums of them compare exactly where lots' don't.
const sharesOf = (lots: number) => Math.round(lots * SHARES_PER_LOT)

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

// A broker whose whole day on the filed side equals the filing, and its lots
// that side.
export interface ExactFit {
  readonly broker: string
  readonly lots: number
}

// The brokers whose whole day on `side` equals the filing.
const exactFits = (
  filed: FiledAt,
  side: FiledSide["side"],
  totals: StockDay["totals"]
) =>
  Effect.sync(() => {
    let shares = 0
    let value = 0
    for (const [price, at] of filed) {
      shares += at
      value += at * price
    }
    return totals
      .map((day) => ({
        broker: day.broker,
        lots: side === "buy" ? day.buyLots : day.sellLots,
        value: side === "buy" ? day.buyValue : day.sellValue,
      }))
      .filter(
        (day) =>
          Math.abs(sharesOf(day.lots) - shares) <= SHARES_TOLERANCE &&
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
  side: "buyer" | "seller",
  trades: StockDay["trades"]
) =>
  Effect.sync(() => {
    const brokers = new Map<string, Traded>()
    for (const trade of trades) {
      if (trade.board !== MATCHED_BOARD) continue
      let traded = brokers.get(trade[side])
      if (traded === undefined) {
        traded = { all: 0, at: new Map() }
        brokers.set(trade[side], traded)
      }
      const shares = sharesOf(trade.lots)
      traded.all += shares
      if (filed.has(trade.price))
        traded.at.set(trade.price, (traded.at.get(trade.price) ?? 0) + shares)
    }
    return brokers
  })

// The shares `traded` lacks to fit by price: none for a broker that traded
// at least the filed shares, less the tolerance, at every filed price, and
// at least one share at a price it never traded at.
const lacking = (filed: FiledAt, traded: Traded | undefined) => {
  let shares = 0
  for (const [price, wanted] of filed) {
    const held = traded?.at.get(price)
    const least = wanted - SHARES_TOLERANCE
    shares +=
      held === undefined ? Math.max(1, least) : Math.max(0, least - held)
  }
  return shares
}

// The brokers that fit by price, and those that could: a broker whose whole
// day holds more shares than its trades here may have made up what it lacks
// in the ones missing.
const priceFits = (
  filed: FiledAt,
  { side }: FiledSide,
  { trades, totals }: StockDay
) =>
  Effect.map(
    tradedBy(filed, side === "buy" ? "buyer" : "seller", trades),
    (brokers) => {
      const wholeDay = new Map(
        totals.map((day) => [
          day.broker,
          sharesOf(side === "buy" ? day.buyLots : day.sellLots),
        ])
      )
      const fits: Array<string> = []
      let possible = 0
      for (const broker of new Set([...brokers.keys(), ...wholeDay.keys()])) {
        const traded = brokers.get(broker)
        const lacks = lacking(filed, traded)
        if (lacks === 0) fits.push(broker)
        const unseen = (wholeDay.get(broker) ?? 0) - (traded?.all ?? 0)
        if (lacks === 0 || lacks <= unseen) possible++
      }
      return { fits, possible }
    }
  )

// `broker`'s regular-board trades on `side`, those at the prices `at` holds
// when given.
const tradesOf = (
  trades: StockDay["trades"],
  side: "buyer" | "seller",
  broker: string,
  at?: FiledAt
) =>
  Effect.sync(() => {
    const own: Array<CodedTrade> = []
    for (const trade of trades)
      if (
        trade.board === MATCHED_BOARD &&
        trade[side] === broker &&
        (at === undefined || at.has(trade.price))
      )
        own.push(trade)
    return own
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
    trades: yield* tradesOf(
      trades,
      side === "buy" ? "buyer" : "seller",
      broker
    ),
  }
})

// The one broker whose whole day, two trading days before the filed one,
// equals the filing: some filings state the settlement day. Asked only when
// `matchBroker` finds none on the filed day, and by the day's totals alone, as
// nothing weaker names a broker there.
export const earlierDayFit = Effect.fnUntraced(function* (
  filed: FiledSide,
  totals: StockDay["totals"]
): Effect.fn.Return<ExactFit | undefined> {
  const at = yield* filedAt(filed)
  if (at === undefined) return undefined
  const fits = yield* exactFits(at, filed.side, totals)
  return fits.length === 1 ? fits[0] : undefined
})

// The broker `day` points to for `filed`, both of one stock and one day. A
// broker that fits exactly is named before one that fits by price.
export const matchBroker = Effect.fnUntraced(function* (
  filed: FiledSide,
  day: StockDay
): Effect.fn.Return<BrokerMatch> {
  const at = yield* filedAt(filed)
  if (at === undefined) return { outcome: "none" }
  const exact = yield* exactFits(at, filed.side, day.totals)
  const [only] = exact
  if (only !== undefined && exact.length === 1)
    return yield* exactMatch(filed, only, day.trades)
  const { fits, possible } = yield* priceFits(at, filed, day)
  const [broker] = fits
  if (broker !== undefined && possible === 1) {
    const side = filed.side === "buy" ? "buyer" : "seller"
    const trades = yield* tradesOf(day.trades, side, broker, at)
    const shares = trades.reduce((sum, { lots }) => sum + sharesOf(lots), 0)
    return {
      outcome: "named",
      broker,
      fit: "price",
      lots: shares / SHARES_PER_LOT,
      trades,
    }
  }
  return { outcome: fits.length + exact.length > 0 ? "several" : "none" }
})
