// The Order queue route on the live day (spec apinrdw/kumora#988, ticket
// #989): the day asks a ready ingest socket for one page of Stockbit's Order
// Queue, holds the viewer's GET until the page with the same request id comes
// up or the wait runs out, and answers with the decoded orders.
import {
  BrokerCode,
  ORDER_QUEUE_PAGE_SIZE,
  ORDER_QUEUE_WAIT,
  OrderQueueCursor,
  OrderQueueRequestId,
  WIB_UTC_OFFSET_HOURS,
  encodeIngestDown,
  encodeOrderQueueAnswer,
  groupedNumber,
  type FetchedOrderQueue,
  type OrderQueueAnswer,
  type OrderQueuePage,
  type OrderQueueResource,
  type QueueOrder,
} from "@workspace/relay"
import { DateTime, Deferred, Effect, Option, Schema } from "effect"

import type { Sql } from "./day-store.ts"
import { makeOrderQueueSnapshots } from "./order-queue-snapshots.ts"
import { recordedCache } from "./routes.ts"
import type { Peer } from "./trading-day.ts"

// A live answer changes with every fetch and belongs to the viewer who asked
// (spec apinrdw/kumora#988): never kept. A replay time's answer is cached as
// the recorded-day path's are (`recordedCache`).
const LIVE_CACHE = "private, no-store"

// A live fetch's failure: 504 when the page didn't come in time, 502 when it
// came refused or unreadable.
const failed = (status: 502 | 504) =>
  Effect.sync(
    () =>
      new Response(null, { status, headers: { "Cache-Control": LIVE_CACHE } })
  )

const answerOf = Effect.fnUntraced(function* (
  answer: OrderQueueAnswer,
  cacheControl = LIVE_CACHE
) {
  return new Response(yield* Effect.orDie(encodeOrderQueueAnswer(answer)), {
    headers: {
      "Cache-Control": cacheControl,
      "Content-Type": "application/json",
    },
  })
})

// Stockbit's `GET /order-trade/order-queue` page, as its web bundle reads it
// (v3.60.0, chunk 66629 module 4746): `data.orders`,
// `data.pagination.has_next_page` and `data.is_open_market`. Numbers may
// come as numbers or as comma-grouped text. A page longer than the relay
// asks for isn't read, so what a level records stays bounded.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const StockbitPage = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      orders: Schema.Array(Schema.Unknown).check(
        Schema.isMaxLength(ORDER_QUEUE_PAGE_SIZE)
      ),
      pagination: Schema.optionalKey(
        Schema.Struct({ has_next_page: Schema.optionalKey(Schema.Boolean) })
      ),
      is_open_market: Schema.optionalKey(Schema.Boolean),
    }),
  })
)
const Figure = Schema.Union([Schema.Finite, Schema.String])
const StockbitOrder = Schema.Struct({
  exchange_order_number: Schema.Struct({
    full: Schema.String,
    formatted: Schema.String,
  }),
  time: Schema.String,
  action_type: Schema.String,
  price: Figure,
  status: Schema.String,
  open: Figure,
  lot: Figure,
  board_type: Schema.String,
  queue_number: Figure,
  // Empty during the session.
  broker_code: Schema.optionalKey(Schema.String),
})
// A row's order number alone: the next page's cursor, read from the last
// row whether the rest of it reads or not.
const StockbitOrderNumber = Schema.Struct({
  exchange_order_number: Schema.Struct({ full: OrderQueueCursor }),
})
const decodePage = Schema.decodeUnknownOption(StockbitPage)
const decodeOrder = Schema.decodeUnknownOption(StockbitOrder)
const decodeOrderNumber = Schema.decodeUnknownOption(StockbitOrderNumber)
const decodeBroker = Schema.decodeUnknownOption(BrokerCode)
const decodeCursor = Schema.decodeUnknownOption(OrderQueueCursor)

const SIDES: ReadonlyMap<string, QueueOrder["side"]> = new Map([
  ["ACTION_TYPE_BUY", "buy"],
  ["ACTION_TYPE_SELL", "sell"],
])
const STATUSES: ReadonlyMap<string, QueueOrder["status"]> = new Map([
  ["ORDER_STATUS_OPEN", "open"],
  ["ORDER_STATUS_PARTIAL_MATCH", "partial"],
  ["ORDER_STATUS_FULL_MATCH", "matched"],
  ["ORDER_STATUS_WITHDRAWN", "withdrawn"],
  ["ORDER_STATUS_AMEND", "amended"],
])
const BOARDS: ReadonlyMap<string, QueueOrder["board"]> = new Map([
  ["BOARD_TYPE_REGULAR", "RG"],
  ["BOARD_TYPE_CASH", "TN"],
  ["BOARD_TYPE_NEGOTIATION", "NG"],
])

const figureOf = (figure: number | string) =>
  typeof figure === "number" ? Effect.succeed(figure) : groupedNumber(figure)

// Stockbit marks a WIB wall-clock time as UTC ("…T08:59:01Z" is 08:59:01
// WIB), as its dialog reads it back.
const entryTimeOf = (time: string) =>
  Effect.sync(() => {
    const marked = Date.parse(time)
    return Number.isFinite(marked)
      ? Option.some(
          DateTime.makeUnsafe(marked - WIB_UTC_OFFSET_HOURS * 3_600_000)
        )
      : Option.none<DateTime.Utc>()
  })

// One of Stockbit's orders, or none when a field doesn't read: the row is
// left out rather than shown wrong. A broker code that doesn't read (empty
// during the session) is left out alone.
const orderOf = Effect.fnUntraced(function* (raw: unknown) {
  const order = decodeOrder(raw)
  if (Option.isNone(order)) return Option.none<QueueOrder>()
  const row = order.value
  const side = SIDES.get(row.action_type)
  const status = STATUSES.get(row.status)
  const board = BOARDS.get(row.board_type)
  const time = yield* entryTimeOf(row.time)
  const [queue, price, open, lot] = yield* Effect.all([
    figureOf(row.queue_number),
    figureOf(row.price),
    figureOf(row.open),
    figureOf(row.lot),
  ])
  if (
    side === undefined ||
    status === undefined ||
    board === undefined ||
    Option.isNone(time) ||
    ![queue, price, open, lot].every(Number.isFinite)
  )
    return Option.none<QueueOrder>()
  const broker = decodeBroker(row.broker_code)
  const number = decodeCursor(row.exchange_order_number.full)
  if (Option.isNone(number)) return Option.none<QueueOrder>()
  return Option.some<QueueOrder>({
    orderNumber: number.value,
    orderId: row.exchange_order_number.formatted,
    queue,
    time: time.value,
    side,
    price,
    status,
    open,
    lot,
    board,
    ...(Option.isSome(broker) ? { broker: broker.value } : {}),
  })
})

// A page's answer, or none when Stockbit refused it or it isn't a page (a
// challenge's HTML, an error body). The next page goes on from the last row
// Stockbit sent, read or not: a page that says more follow but whose last
// order number doesn't read can't be gone on from, and isn't a page.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
const fetchedOf = Effect.fnUntraced(function* (
  resource: OrderQueueResource,
  page: OrderQueuePage
) {
  if (page.status !== 200) return Option.none<FetchedOrderQueue>()
  const body = decodePage(page.body)
  if (Option.isNone(body)) return Option.none<FetchedOrderQueue>()
  const { data } = body.value
  const more = data.pagination?.has_next_page === true
  const last = decodeOrderNumber(data.orders.at(-1))
  if (more && Option.isNone(last)) return Option.none<FetchedOrderQueue>()
  const rows = yield* Effect.forEach(data.orders, orderOf)
  const orders = rows.filter(Option.isSome).map((order) => order.value)
  const unread = rows.length - orders.length
  // The order just before the first row that didn't read, if both are on this
  // page: every row ahead of that one is an order, and the relay asks for
  // them in queue order.
  const before = orders[rows.findIndex(Option.isNone) - 1]
  return Option.some<FetchedOrderQueue>({
    _tag: "Fetched",
    code: resource.code,
    price: resource.price,
    fetchedAt: page.receivedAt,
    ...(more && Option.isSome(last)
      ? { next: last.value.exchange_order_number.full }
      : {}),
    ...(unread === 0 ? {} : { unread }),
    ...(before === undefined ? {} : { readThrough: before.queue }),
    // Unsaid is taken as open: no Broker column for codes it didn't send.
    marketOpen: data.is_open_market !== false,
    orders,
  })
})

const newRequestId = Effect.sync(() =>
  OrderQueueRequestId.make(crypto.randomUUID())
)

export const makeOrderQueue = Effect.fnUntraced(function* (options: {
  // The day store's database, which keeps the fetched pages.
  readonly sql: Sql
  // Every ingest socket the object holds, ready or not.
  readonly ingests: Effect.Effect<ReadonlyArray<Peer>>
  // Whether the day is live: today's, not sealed.
  readonly live: Effect.Effect<boolean>
  // Whether the day is sealed: its recorded answers never change.
  readonly sealed: Effect.Effect<boolean>
  // Whether Stockbit's feed is connected now, and since when it has been
  // down when it isn't, if it was seen today.
  readonly stockbit: Effect.Effect<{
    readonly connected: boolean
    readonly downSince: DateTime.Utc | undefined
  }>
}) {
  const snapshots = yield* makeOrderQueueSnapshots(options.sql)
  // The requests sent down and not yet answered, by id: what each asked,
  // and its page's answer once it comes, none when it isn't one.
  const waiting = new Map<
    OrderQueueRequestId,
    {
      readonly resource: OrderQueueResource
      readonly paged: Deferred.Deferred<Option.Option<FetchedOrderQueue>>
    }
  >()

  // The newest ready socket: an older one may be a relay that went quiet
  // without closing.
  const readySocket = Effect.gen(function* () {
    for (const peer of [...(yield* options.ingests)].reverse())
      if ((yield* peer.open) && (yield* peer.state) === "ready") return peer
    return undefined
  })

  // The wait for the page, run outside the day's turn: the page arrives
  // through the turn.
  const answerWhenPaged = (
    requestId: OrderQueueRequestId,
    paged: Deferred.Deferred<Option.Option<FetchedOrderQueue>>
  ) =>
    Effect.gen(function* () {
      const page = yield* Effect.timeoutOption(
        Deferred.await(paged),
        ORDER_QUEUE_WAIT
      )
      if (Option.isNone(page)) return yield* failed(504)
      return Option.isNone(page.value)
        ? yield* failed(502)
        : yield* answerOf(page.value.value)
    }).pipe(Effect.ensuring(Effect.sync(() => waiting.delete(requestId))))

  // In the day's turn: the answer at once (a replay time's, not live, not
  // connected), or the wait for the page of the request this sent down.
  // Decision: on-demand fetches ride the ingest socket with a request id
  // (packages/relay/docs/adr/0035-on-demand-fetches-ride-the-ingest-socket-with-a-request-id.md)
  const ask = Effect.fnUntraced(function* (resource: OrderQueueResource) {
    if (resource.at !== undefined)
      return Effect.succeed(
        yield* answerOf(
          yield* snapshots.answerAt(resource, resource.at),
          yield* recordedCache(yield* options.sealed)
        )
      )
    if (!(yield* options.live))
      return Effect.succeed(
        new Response(null, {
          status: 404,
          headers: { "Cache-Control": LIVE_CACHE },
        })
      )
    const stockbit = yield* options.stockbit
    const socket = yield* readySocket
    if (!stockbit.connected || socket === undefined)
      return Effect.succeed(
        yield* answerOf(
          stockbit.downSince === undefined
            ? { _tag: "NotConnected" }
            : { _tag: "NotConnected", since: stockbit.downSince }
        )
      )
    const requestId = yield* newRequestId
    const paged = yield* Deferred.make<Option.Option<FetchedOrderQueue>>()
    waiting.set(requestId, { resource, paged })
    yield* socket.send(
      yield* Effect.orDie(
        encodeIngestDown({
          _tag: "OrderQueueRequest",
          requestId,
          code: resource.code,
          price: resource.price,
          ...(resource.cursor === undefined ? {} : { cursor: resource.cursor }),
        })
      )
    )
    return answerWhenPaged(requestId, paged)
  })

  // A page from the relay, in the day's turn: it answers the request with
  // its id, if one waits, and the day records it. Any other is ignored. One
  // asked before the seal and come up after it is refused: a sealed day's
  // answers never change, and the day answers no page it didn't record.
  // Decision: a day records only the Order queues viewers fetch
  // (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
  const page = Effect.fnUntraced(function* (message: OrderQueuePage) {
    const asked = waiting.get(message.requestId)
    if (asked === undefined) return
    const fetched = (yield* options.sealed)
      ? Option.none<FetchedOrderQueue>()
      : yield* fetchedOf(asked.resource, message)
    if (Option.isSome(fetched))
      yield* snapshots.record(fetched.value, asked.resource.cursor)
    yield* Deferred.succeed(asked.paged, fetched)
  })

  // What the day's move reads: its levels and each one's snapshots.
  const { levels, snapshotsOf } = snapshots
  return { ask, page, levels, snapshotsOf }
})
