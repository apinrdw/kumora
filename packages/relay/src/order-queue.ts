// The Order queue (spec apinrdw/kumora#988): the single orders behind one
// price level, as the trading day answers its route. The day decodes
// Stockbit's page (dashboard order-queue.ts); the page reads this answer.
import { Schema } from "effect"

import { BrokerCode } from "./broker-codes.ts"
import { StockCode } from "./codes.ts"
import { Board } from "./envelope.ts"

// An order's status, as Stockbit's Order Queue names them: open, partially
// matched, matched, withdrawn or amended.
const QueueOrderStatus = Schema.Literals([
  "open",
  "partial",
  "matched",
  "withdrawn",
  "amended",
])

// One order in an Order queue. `orderNumber` is Stockbit's full exchange
// order number, the cursor of the next page; `orderId` the short form its
// Order ID column shows. `queue` is its place in line at the price; `open`
// the lots still resting of its `lot`. `broker` is the member firm that
// placed it, which Stockbit shows only after the close.
const QueueOrder = Schema.Struct({
  orderNumber: Schema.String,
  orderId: Schema.String,
  queue: Schema.Finite,
  time: Schema.DateTimeUtcFromMillis,
  side: Schema.Literals(["buy", "sell"]),
  price: Schema.Finite,
  status: QueueOrderStatus,
  open: Schema.Finite,
  lot: Schema.Finite,
  board: Board,
  broker: Schema.optionalKey(BrokerCode),
})
export type QueueOrder = typeof QueueOrder.Type

// The route's answer: a page fetched from Stockbit just now, with when,
// whether Stockbit holds more after it and whether the market was open (its
// orders carry broker codes only once it isn't); or Stockbit not connected,
// with when its feed was last seen today, if it was. A failed or timed-out
// fetch is an HTTP error, not an answer. Asked at a replay time: the
// snapshot the day recorded at or before it, every page of it, or none
// recorded; with `until`, when the level's next snapshot was fetched,
// before which the answer holds, and whether the market was open at the
// snapshot's first page.
const OrderQueueAnswer = Schema.Union([
  Schema.TaggedStruct("Fetched", {
    code: StockCode,
    price: Schema.Finite,
    fetchedAt: Schema.DateTimeUtcFromMillis,
    hasNextPage: Schema.Boolean,
    marketOpen: Schema.Boolean,
    orders: Schema.Array(QueueOrder),
  }),
  Schema.TaggedStruct("NotConnected", {
    lastSeen: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
  }),
  Schema.TaggedStruct("Recorded", {
    code: StockCode,
    price: Schema.Finite,
    fetchedAt: Schema.DateTimeUtcFromMillis,
    until: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
    marketOpen: Schema.Boolean,
    orders: Schema.Array(QueueOrder),
  }),
  Schema.TaggedStruct("NotRecorded", {
    until: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
  }),
])
export type OrderQueueAnswer = typeof OrderQueueAnswer.Type

export const encodeOrderQueueAnswer = Schema.encodeEffect(
  Schema.fromJsonString(OrderQueueAnswer)
)
export const decodeOrderQueueAnswer = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrderQueueAnswer)
)
