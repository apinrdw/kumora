// The Order queue route on the live day (spec apinrdw/kumora#988, ticket
// #989): the day asks a ready ingest socket for one page of Stockbit's Order
// Queue, holds the viewer's GET until the page with the same request id comes
// up or the wait runs out, and answers with the decoded orders.
import {
  BrokerCode,
  OrderQueueRequestId,
  WIB_UTC_OFFSET_HOURS,
  encodeIngestDown,
  encodeOrderQueueAnswer,
  groupedNumber,
  type OrderQueueAnswer,
  type OrderQueuePage,
  type QueueOrder,
  type RecordedResource,
} from "@workspace/relay"
import { DateTime, Deferred, Effect, Option, Schema } from "effect"

import type { Peer } from "./trading-day.ts"

type OrderQueueResource = Extract<RecordedResource, { _tag: "OrderQueue" }>

// Stockbit's own dialog gives a call 1 s; Kumora's also waits for the relay's
// round trip and the Stockbit pacer, behind any call already spaced there.
const PAGE_WAIT = "8 seconds"

// Live answers change with every fetch: never kept.
const LIVE_CACHE = "private, no-store"

const answered = (status: number, body: string | null = null) =>
  new Response(body, {
    status,
    headers: {
      "Cache-Control": LIVE_CACHE,
      ...(body === null ? {} : { "Content-Type": "application/json" }),
    },
  })

const answerOf = Effect.fnUntraced(function* (answer: OrderQueueAnswer) {
  return answered(200, yield* Effect.orDie(encodeOrderQueueAnswer(answer)))
})

// Stockbit's `GET /order-trade/order-queue` page, as its web bundle reads it
// (v3.60.0, chunk 66629 module 4746): `data.orders`,
// `data.pagination.has_next_page` and `data.is_open_market`. Numbers may come as numbers or as
// comma-grouped text.
const StockbitPage = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      orders: Schema.Array(Schema.Unknown),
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
const decodePage = Schema.decodeUnknownOption(StockbitPage)
const decodeOrder = Schema.decodeUnknownOption(StockbitOrder)
const decodeBroker = Schema.decodeUnknownOption(BrokerCode)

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
const instantOf = (time: string) =>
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
  const time = yield* instantOf(row.time)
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
  return Option.some<QueueOrder>({
    orderNumber: row.exchange_order_number.full,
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
// challenge's HTML, an error body).
const fetchedOf = Effect.fnUntraced(function* (
  resource: OrderQueueResource,
  page: OrderQueuePage
) {
  if (page.status !== 200) return Option.none<OrderQueueAnswer>()
  const body = decodePage(page.body)
  if (Option.isNone(body)) return Option.none<OrderQueueAnswer>()
  const orders = (yield* Effect.forEach(body.value.data.orders, orderOf))
    .filter(Option.isSome)
    .map((order) => order.value)
  return Option.some<OrderQueueAnswer>({
    _tag: "Fetched",
    code: resource.code,
    price: resource.price,
    fetchedAt: page.receivedAt,
    hasNextPage: body.value.data.pagination?.has_next_page === true,
    // Unsaid is taken as open: no Broker column for codes it didn't send.
    marketOpen: body.value.data.is_open_market !== false,
    orders,
  })
})

const newRequestId = Effect.sync(() =>
  OrderQueueRequestId.make(crypto.randomUUID())
)

export const makeOrderQueue = Effect.fnUntraced(function* (options: {
  // Every ingest socket the object holds, ready or not.
  readonly ingests: Effect.Effect<ReadonlyArray<Peer>>
  // Whether the day is live: today's, not sealed.
  readonly live: Effect.Effect<boolean>
  // Whether Stockbit's feed is connected now, and when it was last seen.
  readonly stockbit: Effect.Effect<{
    readonly connected: boolean
    readonly lastSeen: DateTime.Utc | undefined
  }>
}) {
  // The requests sent down and not yet answered, by id.
  const waiting = new Map<
    OrderQueueRequestId,
    Deferred.Deferred<OrderQueuePage>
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
    resource: OrderQueueResource,
    requestId: OrderQueueRequestId,
    paged: Deferred.Deferred<OrderQueuePage>
  ) =>
    Effect.gen(function* () {
      const page = yield* Effect.timeoutOption(Deferred.await(paged), PAGE_WAIT)
      if (Option.isNone(page)) return answered(504)
      const answer = yield* fetchedOf(resource, page.value)
      return Option.isNone(answer)
        ? answered(502)
        : yield* answerOf(answer.value)
    }).pipe(Effect.ensuring(Effect.sync(() => waiting.delete(requestId))))

  // In the day's turn: the answer at once (not live, not connected), or the
  // wait for the page of the request this sent down.
  // Decision: on-demand fetches ride the ingest socket with a request id
  // (packages/relay/docs/adr/0032-on-demand-fetches-ride-the-ingest-socket-with-a-request-id.md)
  const ask = Effect.fnUntraced(function* (resource: OrderQueueResource) {
    if (!(yield* options.live)) return Effect.succeed(answered(404))
    const stockbit = yield* options.stockbit
    const socket = yield* readySocket
    if (!stockbit.connected || socket === undefined)
      return Effect.succeed(
        yield* answerOf(
          stockbit.lastSeen === undefined
            ? { _tag: "NotConnected" }
            : { _tag: "NotConnected", lastSeen: stockbit.lastSeen }
        )
      )
    const requestId = yield* newRequestId
    const paged = yield* Deferred.make<OrderQueuePage>()
    waiting.set(requestId, paged)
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
    return answerWhenPaged(resource, requestId, paged)
  })

  // A page from the relay: it answers the request with its id, if one waits.
  // Any other is ignored.
  const page = (message: OrderQueuePage) =>
    Effect.suspend(() => {
      const paged = waiting.get(message.requestId)
      return paged === undefined
        ? Effect.void
        : Effect.asVoid(Deferred.succeed(paged, message))
    })

  return { ask, page }
})
