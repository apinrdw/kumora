// The transactions an Insider tab's row expands to (spec apinrdw/kumora#1177,
// ticket #1178), as filed and in the order filed, and the brokers they went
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

// Undefined where the ownership change states none.
export const InsiderTransaction = Schema.Struct({
  kind: Schema.Literals(["buy", "sell", "other"]),
  shares: Schema.UndefinedOr(Schema.Number),
  price: Schema.UndefinedOr(Schema.Number),
  // As filed, so it can be no real date.
  day: Schema.UndefinedOr(Schema.String),
  // Its place in the row's `purposes`: an ownership change repeats one long
  // purpose on hundreds of transactions.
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
      // The first and last day its trades were matched on.
      first: WibDate,
      last: WibDate,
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

const isRealDay = Schema.is(WibDate)

// What names the broker of a trade day: a reported one stands over what is
// `inferred`. So on an undivided day an inferred one stands only if it is one
// of those KSEI's record names, or that leaves it open.
const tradeBroker = Effect.fnUntraced(function* (
  day: string,
  reported: Evidence["reported"],
  inferred: Effect.Effect<InferredBroker>
) {
  const brokers = reported?.byDay.get(day)
  if (brokers !== undefined)
    return { _tag: "Reported", brokers } satisfies TransactionBroker
  const answer = yield* inferred
  const undivided = reported?.undivided.get(day)
  if (
    answer._tag === "Unnamed" ||
    undivided === undefined ||
    undivided.isOpen ||
    undivided.brokers.includes(answer.broker)
  )
    return answer
  return { _tag: "Unnamed", reason: "several" } satisfies TransactionBroker
})

// The brokers the shares of a trade day went through, each with the day it was
// matched on: the filed one where KSEI reports it. All those KSEI names for an
// undivided day count: it went through some of them.
const throughOn = ({ day, broker }: TradeDay, reported: Evidence["reported"]) =>
  Effect.sync(() => {
    const through = new Map<BrokerCode | "custodian", WibDate>()
    if (reported !== undefined) {
      const on = isRealDay(day) ? day : reported.day
      for (const each of reported.undivided.get(day)?.brokers ?? [])
        through.set(each, on)
      if (broker._tag === "Reported")
        for (const each of broker.brokers) through.set(each, on)
    }
    if (broker._tag === "Inferred")
      through.set(broker.broker, broker.matchedDay)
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

interface RowBroker {
  readonly shares: number
  readonly first: WibDate
  readonly last: WibDate
  // Whether a trade of the row went through it.
  readonly traded: boolean
}

// `held`, if any, with `shares` more matched on `day`.
const withTrades = (
  held: RowBroker | undefined,
  day: WibDate,
  shares: number
) =>
  Effect.sync((): RowBroker => {
    const { first, last } = held?.traded ? held : { first: day, last: day }
    return {
      shares: (held?.shares ?? 0) + shares,
      first: day < first ? day : first,
      last: day > last ? day : last,
      traded: true,
    }
  })

// The brokers a row lists, KSEI's and those of its trade days, each with the
// shares of the days that went through it and the first and last day they were
// matched on; the days with one; and why the
// others have none.
//
// Which broker of several moved how much isn't told, so a day's shares count
// for each.
const brokersThrough = Effect.fnUntraced(function* (
  tradeDays: ReadonlyArray<TradeDay>,
  reported: Evidence["reported"]
) {
  // One KSEI names on a row without a trade of its own has KSEI's day.
  const found = new Map<BrokerCode | "custodian", RowBroker>(
    reported?.all.map((broker) => [
      broker,
      { shares: 0, first: reported.day, last: reported.day, traded: false },
    ])
  )
  const reasons = new Set<UnnamedReason>()
  let named = 0
  for (const each of tradeDays) {
    const through = yield* throughOn(each, reported)
    if (through.size > 0) named++
    else if (each.broker._tag === "Unnamed") reasons.add(each.broker.reason)
    for (const [broker, day] of through)
      found.set(broker, yield* withTrades(found.get(broker), day, each.shares))
  }
  return { found, named, reasons }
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
  return [...(yield* brokersThrough(tradeDays, reported)).found.keys()]
})

// A row's brokers. One both reported and inferred is shown as reported, and
// brokers of as many shares keep KSEI's order.
const rowBrokers = Effect.fnUntraced(function* (
  tradeDays: ReadonlyArray<TradeDay>,
  reported: Evidence["reported"]
) {
  const { found, named, reasons } = yield* brokersThrough(tradeDays, reported)
  const mostFirst = [...found].sort(([, a], [, b]) => b.shares - a.shares)
  return {
    brokers: yield* Effect.forEach(
      mostFirst,
      Effect.fnUntraced(function* ([broker, { first, last }]) {
        return {
          broker,
          first,
          last,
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
