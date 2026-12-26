// The transactions an Insider tab's row expands to (spec apinrdw/kumora#1177,
// ticket #1178), as filed and in the filing's order, and the brokers they went
// through (ticket #1179): each transaction's, and the row's.
import { BrokerCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { InferredBroker, UnnamedReason } from "../inferred-brokers/read.ts"
import { ReportedBrokers, type ReportedOfRow } from "./ksei-moves.ts"

// What names a transaction's broker, or says why nothing does.
const TransactionBroker = Schema.Union([
  // The brokers KSEI's record shows the shares moved through, largest change
  // first.
  Schema.TaggedStruct("Reported", { brokers: ReportedBrokers }),
  InferredBroker,
])
export type TransactionBroker = typeof TransactionBroker.Type

// Undefined where the filing states none.
export const InsiderTransaction = Schema.Struct({
  kind: Schema.Literals(["buy", "sell", "other"]),
  shares: Schema.UndefinedOr(Schema.Number),
  price: Schema.UndefinedOr(Schema.Number),
  // As filed, so it can be no real date.
  day: Schema.UndefinedOr(Schema.String),
  // Its place in the row's `purposes`: a filing repeats one long purpose on
  // hundreds of transactions.
  purpose: Schema.UndefinedOr(Schema.Number),
  // Undefined for an other transaction, which is no trade, and for one
  // without a day, which nothing can be matched to.
  broker: Schema.UndefinedOr(TransactionBroker),
})
export type InsiderTransaction = typeof InsiderTransaction.Type

// The brokers of a row's trade days. A trade day here is a day's buys, or its
// sells: a broker is matched to each apart, so a day with both is two.
export const RowBrokers = Schema.Struct({
  // Each broker once, the one with the most lots first.
  brokers: Schema.Array(
    Schema.Struct({
      broker: Schema.Union([BrokerCode, Schema.Literal("custodian")]),
      // Undefined for a reported one. An inferred one holds the filed days
      // whose trades were matched on another day.
      inferred: Schema.UndefinedOr(
        Schema.Struct({
          otherDays: Schema.Array(
            Schema.Struct({ day: Schema.String, matchedDay: WibDate })
          ),
        })
      ),
    })
  ),
  // The trade days, and those of them a broker is found for.
  days: Schema.Number,
  named: Schema.Number,
  // Why the others have none, each reason once.
  reasons: Schema.Array(UnnamedReason),
})
export type RowBrokers = typeof RowBrokers.Type

interface Filed {
  readonly kind: InsiderTransaction["kind"]
  readonly shares: number | null
  readonly price: number | null
  readonly date: string | null
  readonly purpose: string | null
}

// What is known of the brokers of a row's trades.
interface Evidence {
  // KSEI's, where its record agrees with the row.
  readonly reported: ReportedOfRow | undefined
  readonly inferred: (
    side: "buy" | "sell",
    day: string
  ) => Effect.Effect<InferredBroker>
}

interface TradeDay {
  readonly day: string
  readonly broker: TransactionBroker
  shares: number
}

// What names the broker of a trade day: a reported one stands over what is
// `inferred`.
const tradeBroker = (
  day: string,
  reported: Evidence["reported"],
  inferred: Effect.Effect<InferredBroker>
): Effect.Effect<TransactionBroker> => {
  const brokers = reported?.byDay.get(day)
  return brokers === undefined
    ? inferred
    : Effect.succeed({ _tag: "Reported", brokers })
}

// The brokers the shares of a trade day went through. KSEI's all count for an
// undivided day: it went through some of them.
const throughOn = ({ day, broker }: TradeDay, reported: Evidence["reported"]) =>
  Effect.sync(() => {
    const through = new Set(reported?.undivided.has(day) ? reported.all : [])
    if (broker._tag === "Reported")
      for (const each of broker.brokers) through.add(each)
    if (broker._tag === "Inferred") through.add(broker.broker)
    return through
  })

// The filed days whose trades point to `code` on another day.
const otherDaysOf = (
  code: BrokerCode | "custodian",
  tradeDays: ReadonlyArray<TradeDay>
) =>
  Effect.sync(() => {
    const days = new Map<string, WibDate>()
    for (const { day, broker } of tradeDays)
      if (
        broker._tag === "Inferred" &&
        broker.broker === code &&
        broker.matchedDay !== day
      )
        days.set(day, broker.matchedDay)
    return [...days].map(([day, matchedDay]) => ({ day, matchedDay }))
  })

// The brokers a row lists, KSEI's and those of its trade days, each with the
// shares of the days that went through it; the days with one; and why the
// others have none.
//
// Which broker of several moved how much isn't told, so a day's shares count
// for each.
const brokersThrough = Effect.fnUntraced(function* (
  tradeDays: ReadonlyArray<TradeDay>,
  reported: Evidence["reported"]
) {
  const shares = new Map<BrokerCode | "custodian", number>(
    reported?.all.map((broker) => [broker, 0])
  )
  const reasons = new Set<UnnamedReason>()
  let named = 0
  for (const each of tradeDays) {
    const through = yield* throughOn(each, reported)
    if (through.size > 0) named++
    else if (each.broker._tag === "Unnamed") reasons.add(each.broker.reason)
    for (const broker of through)
      shares.set(broker, (shares.get(broker) ?? 0) + each.shares)
  }
  return { shares, named, reasons }
})

// The brokers a filed row's Brokers cell lists, in no order, from its
// `reported` ones and the `answers` that name one inferred: the broker filter
// keeps the rows by it.
export const listedBrokers = Effect.fnUntraced(function* (
  answers: ReadonlyArray<{
    readonly day: string
    readonly broker: InferredBroker
  }>,
  reported: Evidence["reported"]
) {
  const tradeDays = yield* Effect.forEach(answers, ({ day, broker }) =>
    Effect.map(
      tradeBroker(day, reported, Effect.succeed(broker)),
      (named): TradeDay => ({ day, broker: named, shares: 0 })
    )
  )
  return [...(yield* brokersThrough(tradeDays, reported)).shares.keys()]
})

// A row's brokers. One both reported and inferred is shown as reported, and
// brokers of as many shares keep KSEI's order.
const rowBrokers = Effect.fnUntraced(function* (
  tradeDays: ReadonlyArray<TradeDay>,
  reported: Evidence["reported"]
) {
  const { shares, named, reasons } = yield* brokersThrough(tradeDays, reported)
  const mostFirst = [...shares].sort(([, a], [, b]) => b - a)
  return {
    brokers: yield* Effect.forEach(
      mostFirst,
      Effect.fnUntraced(function* ([broker]) {
        return {
          broker,
          inferred: reported?.all.includes(broker)
            ? undefined
            : { otherDays: yield* otherDaysOf(broker, tradeDays) },
        }
      })
    ),
    days: tradeDays.length,
    named,
    reasons: [...reasons],
  } satisfies RowBrokers
})

// `filed` as a row's transactions, `purposes` the row's, and the row's
// brokers. An other transaction is no trade, so it has no broker.
export const insiderTransactions = Effect.fnUntraced(function* (
  filed: ReadonlyArray<Filed>,
  purposes: ReadonlyArray<string>,
  { reported, inferred }: Evidence
) {
  const places = new Map(purposes.map((purpose, place) => [purpose, place]))
  // By side and day, so a day's transactions share one answer.
  const tradeDays = new Map<string, TradeDay>()
  const brokerOf = Effect.fnUntraced(function* (
    side: "buy" | "sell",
    day: string,
    shares: number
  ) {
    const key = `${side} ${day}`
    const held = tradeDays.get(key)
    if (held !== undefined) {
      held.shares += shares
      return held.broker
    }
    const broker = yield* tradeBroker(day, reported, inferred(side, day))
    tradeDays.set(key, { day, broker, shares })
    return broker
  })
  const transactions: Array<InsiderTransaction> = []
  for (const { kind, shares, price, date, purpose } of filed)
    transactions.push({
      kind,
      shares: shares ?? undefined,
      price: price ?? undefined,
      day: date ?? undefined,
      purpose: purpose === null ? undefined : places.get(purpose),
      broker:
        kind === "other" || date === null
          ? undefined
          : yield* brokerOf(kind, date, shares ?? 0),
    })
  return {
    transactions,
    brokers: yield* rowBrokers([...tradeDays.values()], reported),
  }
})
