// The transactions an Insider tab's row expands to (spec apinrdw/kumora#1177,
// ticket #1178), as filed and in the filing's order.
import { Effect, Schema } from "effect"

import { ReportedBrokers } from "./ksei-moves.ts"

// What names a transaction's broker: a tagged union, so another kind of
// evidence, or the reason there is none, is another member.
const TransactionBroker = Schema.TaggedUnion({
  // The brokers KSEI's record shows the shares moved through, largest change
  // first.
  Reported: { brokers: ReportedBrokers },
})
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
  broker: Schema.UndefinedOr(TransactionBroker),
})
export type InsiderTransaction = typeof InsiderTransaction.Type

interface Filed {
  readonly kind: InsiderTransaction["kind"]
  readonly shares: number | null
  readonly price: number | null
  readonly date: string | null
  readonly purpose: string | null
}

// `filed` as a row's transactions: `purposes` the row's, `brokers` the
// reported ones by transaction day. An other transaction is no trade, so it
// has no broker.
export const insiderTransactions = (
  filed: ReadonlyArray<Filed>,
  purposes: ReadonlyArray<string>,
  brokers: ReadonlyMap<string, ReportedBrokers> | undefined
) =>
  Effect.sync(() => {
    const places = new Map(purposes.map((purpose, place) => [purpose, place]))
    return filed.map(({ kind, shares, price, date, purpose }) => {
      const reported =
        kind === "other" || date === null ? undefined : brokers?.get(date)
      return {
        kind,
        shares: shares ?? undefined,
        price: price ?? undefined,
        day: date ?? undefined,
        purpose: purpose === null ? undefined : places.get(purpose),
        broker: reported && { _tag: "Reported", brokers: reported },
      } satisfies InsiderTransaction
    })
  })
