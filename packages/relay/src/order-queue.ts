// The Order queue (spec apinrdw/kumora#988): the single orders behind one
// price level, as the trading day answers its route. The day decodes
// Stockbit's page (dashboard order-queue.ts); the page reads this answer.
import { Effect, Schema } from "effect"

import { BrokerCode } from "./broker-codes.ts"
import { StockCode } from "./codes.ts"
import { Board, OrderQueueCursor, OrderQueuePrice } from "./envelope.ts"

// The orders a page holds at most: the relay asks Stockbit for pages of 100,
// its own page size, and the day refuses a longer one, so what a level
// records stays bounded.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
export const ORDER_QUEUE_PAGE_SIZE = 100

// How long a viewer's fetch waits for its page: the day answers the GET as
// timed out after it, and the relay gives up a request still waiting in the
// Stockbit pacer by then, so a call nobody waits for never reaches
// Stockbit. Stockbit's own dialog gives a call 1 s; Kumora's also waits for
// the relay's round trip and the pacer, behind any call already spaced
// there.
// Decision: on-demand fetches ride the ingest socket with a request id
// (packages/relay/docs/adr/0035-on-demand-fetches-ride-the-ingest-socket-with-a-request-id.md)
export const ORDER_QUEUE_WAIT = "8 seconds"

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
// the lots of its `lot` still open. `broker` is the member firm that
// placed it, which Stockbit shows only after the close.
const QueueOrder = Schema.Struct({
  orderNumber: OrderQueueCursor,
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

// What an answer says of the rows Stockbit sent that didn't read and were
// left out, only when some were. `unread` is how many. `readThrough` is the
// queue number of the last order before the first of them: the orders up to
// it have every order ahead of them in the answer, and those past it may
// not. It is absent when no order comes before that row in the answer.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
const UNREAD = {
  unread: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
  ),
  readThrough: Schema.optionalKey(Schema.Finite),
}

// `next` is the cursor of Stockbit's next page, when it holds one: the order
// number of the last row it sent, whether that row read or not, so rows left
// out never end the paging or start it again from an earlier order.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
const Fetched = Schema.TaggedStruct("Fetched", {
  code: StockCode,
  price: OrderQueuePrice,
  fetchedAt: Schema.DateTimeUtcFromMillis,
  next: Schema.optionalKey(OrderQueueCursor),
  ...UNREAD,
  marketOpen: Schema.Boolean,
  orders: Schema.Array(QueueOrder),
})
// A page fetched from Stockbit just now.
export type FetchedOrderQueue = typeof Fetched.Type

const Recorded = Schema.TaggedStruct("Recorded", {
  code: StockCode,
  price: OrderQueuePrice,
  fetchedAt: Schema.DateTimeUtcFromMillis,
  until: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
  ...UNREAD,
  marketOpen: Schema.Boolean,
  orders: Schema.Array(QueueOrder),
})
// A snapshot the day recorded, as a replay time inside it answers.
export type OrderQueueSnapshot = typeof Recorded.Type

// The orders of a level's pages in queue order, with what they say of the
// rows left out.
export type OrderQueueOrders = Pick<
  OrderQueueSnapshot,
  "orders" | "unread" | "readThrough"
>

// `page` joined after the pages `before` it. The level's first row that
// didn't read decides `readThrough`: when it opens `page`, the last order
// before it is the last of the pages before.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
export const joinOrderQueuePage = (
  before: OrderQueueOrders,
  page: OrderQueueOrders
) =>
  Effect.sync((): OrderQueueOrders => {
    const unread = (before.unread ?? 0) + (page.unread ?? 0)
    const readThrough =
      before.unread === undefined
        ? (page.readThrough ?? before.orders.at(-1)?.queue)
        : before.readThrough
    return {
      orders: [...before.orders, ...page.orders],
      ...(unread === 0 ? {} : { unread }),
      ...(unread === 0 || readThrough === undefined ? {} : { readThrough }),
    }
  })

// The route's answer: a page fetched from Stockbit just now, with when, the
// cursor of the page after it if Stockbit holds one, how many of its rows
// didn't read, and whether the market was open (its orders carry broker
// codes only once it isn't); or Stockbit not connected,
// with since when its feed has been down today, if it was seen today. A
// failed or timed-out fetch is an HTTP error, not an answer. Asked at a
// replay time: the snapshot the day recorded at or before it, every page of
// it, or none recorded; with `until`, when the level's next snapshot was
// fetched, before which the answer holds, how many rows of its pages didn't
// read, and whether the market was open at the snapshot's first page.
// Decision: a recorded Order queue is stored in the route's answer encoding
// (packages/relay/docs/adr/0033-a-recorded-order-queue-is-stored-in-the-route-s-answer-encoding.md)
const OrderQueueAnswer = Schema.Union([
  Fetched,
  Schema.TaggedStruct("NotConnected", {
    since: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
  }),
  Recorded,
  Schema.TaggedStruct("NotRecorded", {
    until: Schema.optionalKey(Schema.DateTimeUtcFromMillis),
  }),
])
export type OrderQueueAnswer = typeof OrderQueueAnswer.Type

// Decision: a recorded Order queue is stored in the route's answer encoding
// (packages/relay/docs/adr/0033-a-recorded-order-queue-is-stored-in-the-route-s-answer-encoding.md)
export const encodeOrderQueueAnswer = Schema.encodeEffect(
  Schema.fromJsonString(OrderQueueAnswer)
)
export const decodeOrderQueueAnswer = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrderQueueAnswer)
)
