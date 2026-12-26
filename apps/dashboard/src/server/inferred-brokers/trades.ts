// The running trades behind an inferred broker (spec apinrdw/kumora#1177,
// ticket #1181), read when a member opens them on the Insider tab: those the
// run stored with its answer (store.ts), while that answer is current.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import {
  BrokerCode,
  SHARES_PER_LOT,
  type StockCode,
  WibDate,
} from "@workspace/relay"
import { Effect, Schema } from "effect"

import { TRADES_LISTED } from "@/domain/inferred-broker"
import { reportKey } from "@/domain/ownership-changes"

import { readBuiltDays } from "../broker-totals/db.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { inferredBrokers, matchesIn } from "./read.ts"

// What a broker is inferred for: a holder's buys, or its sells, of one day in
// an ownership change.
export const FiledSideKey = Schema.Struct({
  disclosure: DisclosureKey,
  // The holder's number in the change, 1 to N.
  number: Schema.Int,
  side: Schema.Literals(["buy", "sell"]),
  // As filed.
  day: WibDate,
})
export type FiledSideKey = typeof FiledSideKey.Type

const Trade = Schema.Struct({
  // Epoch ms; null for a trade a broker codes walk filled in.
  time: Schema.NullOr(Schema.Number),
  price: Schema.Number,
  lots: Schema.Number,
})

const Figures = Schema.Struct({
  fit: Schema.Literals(["exact", "price"]),
  filedShares: Schema.Number,
  brokerLots: Schema.Number,
  keptLots: Schema.Number,
  count: Schema.Number,
})

const BrokerTrades = Schema.Struct({
  broker: BrokerCode,
  matchedDay: WibDate,
  // `price`: the trades are the broker's at the filed prices. `exact`: all it
  // made that side.
  fit: Figures.fields.fit,
  filedLots: Schema.Number,
  // The broker's lots the ownership change was matched against.
  brokerLots: Schema.Number,
  // Those of the trades kept, `count` of them. Fewer than brokerLots only for
  // an exact fit on a day matched from R2, whose tape lacks the trades a
  // broker codes walk filled in.
  keptLots: Schema.Number,
  count: Schema.Number,
  // In time order, the first TRADES_LISTED.
  trades: Schema.Array(
    Schema.Struct({
      // Undefined where it isn't kept.
      time: Schema.UndefinedOr(Schema.Number),
      price: Schema.Number,
      lots: Schema.Number,
    })
  ),
})
export type BrokerTrades = typeof BrokerTrades.Type

// Lots add up to whole shares, which a sum of fractions can miss by a hair.
const wholeShares = (lots: number) =>
  Effect.succeed(Math.round(lots * SHARES_PER_LOT) / SHARES_PER_LOT)

const KEY = "(disclosure_key, holder_number, kind, day) = (?, ?, ?, ?)"

// Undefined when no broker is inferred for `filed`, in a change of `code`, or
// the answer that named one is no longer current.
export const brokerTrades = Effect.fnUntraced(function* (
  code: StockCode,
  filed: FiledSideKey
) {
  const { disclosure, number, side, day } = filed
  const key = [disclosure, number, side, day]
  // The trades past TRADES_LISTED are one row, numbered as the last of them and
  // with all their lots (store.ts), so the highest number counts them all.
  //
  // One batch, so the trades are of the answer they are read with.
  const [[matches = [], figures = [], trades = []], built] = yield* Effect.all(
    [
      (yield* HoldingsDb).batch([
        {
          sql:
            "WITH page AS (SELECT disclosure_key FROM ownership_change " +
            "WHERE disclosure_key = ? AND stock_code = ?) " +
            (yield* matchesIn("page")),
          params: [disclosure, code],
        },
        {
          sql: `SELECT m.fit, m.broker_lots AS brokerLots,
            (SELECT coalesce(sum(shares), 0) FROM ownership_change_transaction
              WHERE (disclosure_key, holder_number, kind, date) =
                (m.disclosure_key, m.holder_number, m.kind, m.day)
            ) AS filedShares,
            coalesce(max(t.number), 0) AS count, coalesce(sum(t.lots), 0) AS keptLots
            FROM (SELECT * FROM inferred_broker_match
              WHERE ${KEY} AND outcome = 'named') m
            LEFT JOIN inferred_broker_trade t
              USING (disclosure_key, holder_number, kind, day)
            GROUP BY m.day`,
          params: key,
        },
        {
          sql: `SELECT time, price, lots FROM inferred_broker_trade
            WHERE ${KEY} AND number <= ${TRADES_LISTED} ORDER BY number`,
          params: key,
        },
      ]),
      readBuiltDays,
    ],
    { concurrency: "unbounded" }
  )
  const inferred = yield* (yield* inferredBrokers(matches, built))(
    yield* reportKey(disclosure, number),
    side,
    day
  )
  const [found] = yield* decodeRows(Figures)(figures)
  if (inferred._tag !== "Inferred" || found === undefined) return undefined
  return {
    broker: inferred.broker,
    matchedDay: inferred.matchedDay,
    fit: found.fit,
    filedLots: found.filedShares / SHARES_PER_LOT,
    brokerLots: yield* wholeShares(found.brokerLots),
    keptLots: yield* wholeShares(found.keptLots),
    count: found.count,
    trades: (yield* decodeRows(Trade)(trades)).map(({ time, ...trade }) => ({
      ...trade,
      time: time ?? undefined,
    })),
  } satisfies BrokerTrades
})
