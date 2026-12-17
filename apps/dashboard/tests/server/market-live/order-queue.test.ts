// The Order queue route on the trading day (spec apinrdw/kumora#988, ticket
// #989): the day sends an OrderQueueRequest down a ready ingest socket, holds
// the GET until the page with the same request id comes up, and answers with
// its decoded orders. Driven through the day's edges with a fake ingest
// socket; time moves only by TestClock.
import { assert, describe, it } from "@effect/vitest"
import {
  IngestProtocolVersion,
  ORDER_QUEUE_PAGE_SIZE,
  OrderQueueCursor,
  StockCode,
  WibDate,
  decodeIngestDown,
  decodeOrderQueueAnswer,
  encodeIngestUp,
  joinOrderQueuePage,
  type IngestUp,
  type OrderQueueOrders,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Fiber, Layer, Scope, type Duration } from "effect"
import { TestClock } from "effect/testing"

import { queueRows } from "@/components/order-queue/order-queue-view"
import {
  makeTradingDay,
  type Peer,
  type PeerState,
} from "@/server/market-live/trading-day"

import { memorySql } from "./sql"

const TOKEN = "e2e-ingest-token"
const DAY = WibDate.make("2026-12-17")
const SINI = StockCode.make("SINI")

class FakeSocket implements Peer {
  opened = true
  open = Effect.sync(() => this.opened)
  readonly sent: Array<string> = []
  private current: PeerState = "new"
  send = (text: string) => Effect.sync(() => void this.sent.push(text))
  close = () => Effect.void
  state = Effect.sync(() => this.current)
  setState = (state: PeerState) =>
    Effect.sync(() => {
      this.current = state
    })
}

const env = Layer.succeed(WorkerEnv)(
  // Only the binding the object reads.
  { INGEST_TOKEN: TOKEN } as unknown as WorkerEnv["Service"]
)

// Stockbit's `data` for two orders at 7,800: its times are WIB wall-clock
// times marked as UTC (read from Stockbit's web bundle, v3.60.0). During the
// session its broker codes are empty; after the close they are filled.
const stockbitPage = (
  hasNextPage: boolean,
  closed?: { readonly brokers: readonly [string, string] }
) =>
  JSON.stringify({
    message: "Successfully retrieved order queue",
    data: {
      orders: [
        {
          exchange_order_number: {
            full: "20261217000101",
            formatted: "101",
          },
          time: "2026-12-17T08:59:01Z",
          action_type: "ACTION_TYPE_BUY",
          price: 7800,
          status: "ORDER_STATUS_PARTIAL_MATCH",
          open: 40,
          lot: 57,
          board_type: "BOARD_TYPE_REGULAR",
          queue_number: "1",
          queue_lot: 0,
          broker_code: closed?.brokers[0] ?? "",
          stock_code: "SINI",
          order_number: "101",
        },
        {
          exchange_order_number: {
            full: "20261217000245",
            formatted: "245",
          },
          time: "2026-12-17T09:00:12Z",
          action_type: "ACTION_TYPE_BUY",
          price: "7,800",
          status: "ORDER_STATUS_OPEN",
          open: "1,200",
          lot: "1,200",
          board_type: "BOARD_TYPE_REGULAR",
          queue_number: "2",
          queue_lot: 40,
          broker_code: closed?.brokers[1] ?? "",
          stock_code: "SINI",
          order_number: "245",
        },
      ],
      pagination: { has_next_page: hasNextPage },
      is_open_market: closed === undefined,
    },
  })

// One more page of the level: Stockbit's orders after the first page's last,
// each an open buy of 10 lots, queued in the order given. A status given is
// Stockbit's own, which the day may not know; `row` replaces any of the
// row's other fields.
const laterPage = (
  orders: ReadonlyArray<{
    readonly number: string
    readonly queue: number
    readonly status?: string
    readonly row?: Readonly<Record<string, unknown>>
  }>,
  hasNextPage = false
) =>
  JSON.stringify({
    data: {
      orders: orders.map(({ number, queue, status, row }) => ({
        exchange_order_number: { full: number, formatted: number.slice(-3) },
        time: "2026-12-17T09:05:00Z",
        action_type: "ACTION_TYPE_BUY",
        price: 7800,
        status: status ?? "ORDER_STATUS_OPEN",
        open: 10,
        lot: 10,
        board_type: "BOARD_TYPE_REGULAR",
        queue_number: queue,
        ...row,
      })),
      pagination: { has_next_page: hasNextPage },
    },
  })

const tradingDay = Effect.fnUntraced(function* (
  date: WibDate = DAY,
  now = "2026-12-17T02:30:00.000Z",
  sql = memorySql()
) {
  // Session 1 runs.
  yield* TestClock.setTime(Date.parse(now))
  const relays: Array<FakeSocket> = []
  const scope = yield* Scope.make()
  const day = yield* makeTradingDay({
    sql,
    date,
    viewers: Effect.succeed([]),
    viewersOf: () => Effect.succeed([]),
    ingests: Effect.sync(() => relays),
  }).pipe(Scope.provide(scope))
  const ingest = (socket: FakeSocket, text: string) =>
    day.ingestMessage(socket, text).pipe(Effect.provide(env))
  const connect = Effect.gen(function* () {
    const socket = new FakeSocket()
    relays.push(socket)
    yield* ingest(
      socket,
      yield* encodeIngestUp({
        _tag: "Token",
        protocolVersion: IngestProtocolVersion,
        token: TOKEN,
      })
    )
    return socket
  })
  const send = Effect.fnUntraced(function* (
    socket: FakeSocket,
    message: IngestUp
  ) {
    yield* ingest(socket, yield* encodeIngestUp(message))
  })
  // Stockbit's feed shows a sign of life on the socket.
  const stockbitAlive = (socket: FakeSocket) =>
    Effect.flatMap(DateTime.now, (at) =>
      send(socket, {
        _tag: "FeedStatus",
        protocolVersion: IngestProtocolVersion,
        feed: "Stockbit",
        connection: "A",
        at,
        status: "alive",
      })
    )
  const page = (
    socket: FakeSocket,
    requestId: string,
    body: string,
    status = 200
  ) =>
    Effect.flatMap(DateTime.now, (receivedAt) =>
      send(socket, {
        _tag: "OrderQueuePage",
        protocolVersion: IngestProtocolVersion,
        requestId: requestId as never,
        receivedAt,
        status,
        body,
      })
    )
  // The GET, started: it waits for its page. With a cursor, the page a
  // scroll loads after it.
  const ask = (price: number, cursor?: string) =>
    Effect.forkChild(
      day
        .recorded({
          _tag: "OrderQueue",
          code: SINI,
          price,
          ...(cursor === undefined
            ? {}
            : { cursor: OrderQueueCursor.make(cursor) }),
        })
        .pipe(Effect.provide(env)),
      { startImmediately: true }
    )
  // A fetch of `price` answered by `body` once `after` has passed.
  const fetched = Effect.fnUntraced(function* (
    socket: FakeSocket,
    price: number,
    body: string,
    after: Duration.Input,
    cursor?: string
  ) {
    const fiber = yield* ask(price, cursor)
    const request = (yield* requests(socket)).at(-1)!
    yield* TestClock.adjust(after)
    yield* page(socket, request.requestId, body)
    return yield* Fiber.join(fiber)
  })
  // The recorded Order queue at a replay time.
  const recordedAt = (price: number, at: string) =>
    day
      .recorded({
        _tag: "OrderQueue",
        code: SINI,
        price,
        at: DateTime.makeUnsafe(at),
      })
      .pipe(Effect.provide(env))
  // The Order queue requests a socket was sent.
  const requests = (socket: FakeSocket) =>
    Effect.map(
      Effect.forEach(socket.sent, (text) => decodeIngestDown(text)),
      (messages) =>
        messages.flatMap((message) =>
          message._tag === "OrderQueueRequest" ? [message] : []
        )
    )
  const closed = (socket: FakeSocket) =>
    Effect.suspend(() => {
      socket.opened = false
      return day.ingestClosed(socket).pipe(Effect.provide(env))
    })
  return {
    connect,
    stockbitAlive,
    page,
    ask,
    fetched,
    recordedAt,
    requests,
    closed,
    alarm: day.alarm.pipe(Effect.provide(env)),
  }
})

const answerOf = Effect.fnUntraced(function* (response: Response) {
  return yield* decodeOrderQueueAnswer(
    yield* Effect.promise(() => response.text())
  )
})

describe("the Order queue route", () => {
  it.effect(
    "sends one request down and answers from the page with its id",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const fiber = yield* day.ask(7800)
        const [request, ...more] = yield* day.requests(relay)
        assert.strictEqual(more.length, 0)
        assert.strictEqual(request?.code, SINI)
        assert.strictEqual(request?.price, 7800)
        assert.isUndefined(request?.cursor)
        yield* TestClock.adjust("1500 millis")
        yield* day.page(relay, request!.requestId, stockbitPage(true))
        const response = yield* Fiber.join(fiber)
        assert.strictEqual(response.status, 200)
        assert.strictEqual(
          response.headers.get("Cache-Control"),
          "private, no-store"
        )
        const answer = yield* answerOf(response)
        assert.strictEqual(answer._tag, "Fetched")
        if (answer._tag !== "Fetched") return
        assert.strictEqual(
          DateTime.formatIso(answer.fetchedAt),
          "2026-12-17T02:30:01.500Z"
        )
        assert.strictEqual(answer.next, "20261217000245")
        assert.isFalse("unread" in answer)
        assert.isTrue(answer.marketOpen)
        assert.deepStrictEqual(
          answer.orders.map((order) => ({
            ...order,
            time: DateTime.formatIso(order.time),
          })),
          [
            {
              orderNumber: OrderQueueCursor.make("20261217000101"),
              orderId: "101",
              queue: 1,
              time: "2026-12-17T01:59:01.000Z",
              side: "buy",
              price: 7800,
              status: "partial",
              open: 40,
              lot: 57,
              board: "RG",
            },
            {
              orderNumber: OrderQueueCursor.make("20261217000245"),
              orderId: "245",
              queue: 2,
              time: "2026-12-17T02:00:12.000Z",
              side: "buy",
              price: 7800,
              status: "open",
              open: 1200,
              lot: 1200,
              board: "RG",
            },
          ]
        )
      })
  )

  it.effect("a page after a cursor passes the cursor down to the relay", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      const fiber = yield* day.ask(7800, "20261217000245")
      const [request] = yield* day.requests(relay)
      assert.strictEqual(request?.price, 7800)
      assert.strictEqual(request?.cursor, "20261217000245")
      yield* day.page(relay, request!.requestId, stockbitPage(false))
      const answer = yield* Effect.flatMap(Fiber.join(fiber), answerOf)
      assert.isTrue(answer._tag === "Fetched" && !("next" in answer))
    })
  )

  it.effect(
    "after the close, answers that the market is closed with each order's broker code",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const fiber = yield* day.ask(7800)
        const [request] = yield* day.requests(relay)
        yield* day.page(
          relay,
          request!.requestId,
          // A code Stockbit sends that isn't a broker code is left out, not
          // the order.
          stockbitPage(false, { brokers: ["YP", "??"] })
        )
        const answer = yield* answerOf(yield* Fiber.join(fiber))
        assert.strictEqual(answer._tag, "Fetched")
        if (answer._tag !== "Fetched") return
        assert.isFalse(answer.marketOpen)
        assert.deepStrictEqual(
          answer.orders.map((order) => [order.orderId, order.broker]),
          [
            ["101", "YP"],
            ["245", undefined],
          ]
        )
        assert.isFalse("broker" in answer.orders[1]!)
      })
  )

  it.effect("each fetch sends its own request with a new id", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      const first = yield* day.ask(7800)
      const second = yield* day.ask(7800)
      const [a, b] = yield* day.requests(relay)
      assert.notStrictEqual(a?.requestId, b?.requestId)
      yield* day.page(relay, b!.requestId, stockbitPage(false))
      yield* day.page(relay, a!.requestId, stockbitPage(true))
      const [firstAnswer, secondAnswer] = yield* Effect.all([
        Effect.flatMap(Fiber.join(first), answerOf),
        Effect.flatMap(Fiber.join(second), answerOf),
      ])
      assert.isTrue(
        firstAnswer._tag === "Fetched" && firstAnswer.next !== undefined
      )
      assert.isTrue(
        secondAnswer._tag === "Fetched" && secondAnswer.next === undefined
      )
    })
  )

  it.effect("ignores a page with another id, then times out", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      const fiber = yield* day.ask(7800)
      yield* day.page(relay, "someone-else", stockbitPage(true))
      yield* TestClock.adjust("7 seconds")
      assert.isUndefined(fiber.pollUnsafe())
      yield* TestClock.adjust("1 second")
      const response = yield* Fiber.join(fiber)
      assert.strictEqual(response.status, 504)
      assert.strictEqual(
        response.headers.get("Cache-Control"),
        "private, no-store"
      )
    })
  )

  it.effect("a page Stockbit refused answers a failed fetch", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      for (const [status, body] of [
        [401, '{"message":"Unauthorized"}'],
        [0, ""],
        [200, "<html>challenge</html>"],
      ] as const) {
        const fiber = yield* day.ask(7800)
        const request = (yield* day.requests(relay)).at(-1)!
        yield* day.page(relay, request.requestId, body, status)
        assert.strictEqual((yield* Fiber.join(fiber)).status, 502)
      }
    })
  )

  it.effect(
    "with no ready ingest socket, says Stockbit isn't connected and since when",
    () =>
      Effect.gen(function* () {
        const never = yield* tradingDay()
        const unseen = yield* Effect.flatMap(
          Fiber.join(yield* never.ask(7800)),
          answerOf
        )
        assert.deepStrictEqual(unseen, { _tag: "NotConnected" })

        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* TestClock.adjust("5 seconds")
        yield* day.closed(relay)
        yield* TestClock.adjust("1 minute")
        const response = yield* Fiber.join(yield* day.ask(7800))
        assert.strictEqual(response.status, 200)
        assert.strictEqual(
          response.headers.get("Cache-Control"),
          "private, no-store"
        )
        const answer = yield* answerOf(response)
        assert.strictEqual(answer._tag, "NotConnected")
        // Down since the relay closed.
        assert.strictEqual(
          answer._tag === "NotConnected" &&
            answer.since !== undefined &&
            DateTime.formatIso(answer.since),
          "2026-12-17T02:30:05.000Z"
        )
        assert.lengthOf(yield* day.requests(relay), 0)
      })
  )

  it.effect(
    "a restarted day still says since when Stockbit's feed has been down",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        // What the day stored before its object restarted: Stockbit's feed
        // came up at 09:00 WIB and went down at 09:10.
        sql.exec(
          "CREATE TABLE IF NOT EXISTS facts (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID"
        )
        sql.exec(
          "INSERT OR REPLACE INTO facts VALUES ('feed-downs', ?)",
          JSON.stringify({
            Stockbit: [
              {
                from: Date.parse("2026-12-17T01:00:00Z"),
                to: Date.parse("2026-12-17T02:00:00Z"),
              },
              { from: Date.parse("2026-12-17T02:10:00Z") },
            ],
            Ajaib: [{ from: Date.parse("2026-12-17T01:00:00Z") }],
          })
        )
        const day = yield* tradingDay(DAY, "2026-12-17T02:30:00.000Z", sql)
        yield* day.connect
        const answer = yield* Effect.flatMap(
          Fiber.join(yield* day.ask(7800)),
          answerOf
        )
        assert.strictEqual(
          answer._tag === "NotConnected" &&
            answer.since !== undefined &&
            DateTime.formatIso(answer.since),
          "2026-12-17T02:10:00.000Z"
        )
      })
  )

  it.effect("a ready socket without Stockbit's feed is not connected", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      const answer = yield* Effect.flatMap(
        Fiber.join(yield* day.ask(7800)),
        answerOf
      )
      assert.strictEqual(answer._tag, "NotConnected")
      assert.lengthOf(yield* day.requests(relay), 0)
    })
  )

  it.effect("a day that isn't live has no Order queue recorded yet", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay(
        WibDate.make("2026-12-16"),
        "2026-12-17T02:30:00.000Z"
      )
      const relay = yield* day.connect
      const response = yield* Fiber.join(yield* day.ask(7800))
      assert.strictEqual(response.status, 404)
      assert.lengthOf(yield* day.requests(relay), 0)
    })
  )
})

// What a recorded answer shows: its tag, when it was fetched and until when
// it holds, and its orders' numbers in queue order.
const shownOf = Effect.fnUntraced(function* (response: Response) {
  const answer = yield* answerOf(response)
  const iso = (at: DateTime.Utc | undefined) =>
    at === undefined ? undefined : DateTime.formatIso(at)
  switch (answer._tag) {
    case "Recorded":
      return {
        _tag: answer._tag,
        fetchedAt: iso(answer.fetchedAt),
        until: iso(answer.until),
        orders: answer.orders.map((order): string => order.orderNumber),
      }
    case "NotRecorded":
      return { _tag: answer._tag, until: iso(answer.until) }
    default:
      return { _tag: answer._tag }
  }
})

describe("recorded Order queues", () => {
  it.effect(
    "a fetched page answers from its fetch time on, and nothing before",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* day.fetched(relay, 7800, stockbitPage(false), "1500 millis")
        const before = yield* day.recordedAt(7800, "2026-12-17T02:30:01.499Z")
        assert.strictEqual(before.status, 200)
        assert.deepStrictEqual(yield* shownOf(before), {
          _tag: "NotRecorded",
          until: "2026-12-17T02:30:01.500Z",
        })
        const at = yield* day.recordedAt(7800, "2026-12-17T02:30:01.500Z")
        assert.strictEqual(at.headers.get("Cache-Control"), "no-store")
        assert.deepStrictEqual(yield* shownOf(at), {
          _tag: "Recorded",
          fetchedAt: "2026-12-17T02:30:01.500Z",
          until: undefined,
          orders: ["20261217000101", "20261217000245"],
        })
        const answer = yield* answerOf(
          yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
        )
        assert.isTrue(
          answer._tag === "Recorded" &&
            answer.orders[1]?.open === 1200 &&
            DateTime.formatIso(answer.orders[1].time) ===
              "2026-12-17T02:00:12.000Z"
        )
        assert.deepStrictEqual(
          yield* shownOf(
            yield* day.recordedAt(7900, "2026-12-17T08:00:00.000Z")
          ),
          { _tag: "NotRecorded", until: undefined }
        )
        // Asking a recorded Order queue never asks Stockbit.
        assert.lengthOf(yield* day.requests(relay), 1)
      })
  )

  it.effect(
    "a snapshot fetched after the close answers that the market was closed, with its brokers",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* day.fetched(relay, 7800, stockbitPage(false), "1500 millis")
        const open = yield* answerOf(
          yield* day.recordedAt(7800, "2026-12-17T02:30:01.500Z")
        )
        assert.isTrue(open._tag === "Recorded" && open.marketOpen)
        yield* day.fetched(
          relay,
          7800,
          stockbitPage(false, { brokers: ["YP", "CC"] }),
          "1500 millis"
        )
        const closed = yield* answerOf(
          yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
        )
        assert.strictEqual(closed._tag, "Recorded")
        if (closed._tag !== "Recorded") return
        assert.isFalse(closed.marketOpen)
        assert.deepStrictEqual(
          closed.orders.map((order): string | undefined => order.broker),
          ["YP", "CC"]
        )
      })
  )

  it.effect("a scrolled page joins its snapshot; a Refresh starts one", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      yield* day.fetched(relay, 7800, stockbitPage(true), "1 second")
      yield* day.fetched(
        relay,
        7800,
        laterPage([{ number: "20261217000377", queue: 3 }]),
        "1 second",
        "20261217000245"
      )
      yield* TestClock.adjust("1 minute")
      // Stockbit's feed still alive a minute on.
      yield* day.stockbitAlive(relay)
      yield* day.fetched(relay, 7800, stockbitPage(false), "1 second")
      assert.deepStrictEqual(
        yield* shownOf(yield* day.recordedAt(7800, "2026-12-17T02:31:02.999Z")),
        {
          _tag: "Recorded",
          fetchedAt: "2026-12-17T02:30:01.000Z",
          until: "2026-12-17T02:31:03.000Z",
          orders: ["20261217000101", "20261217000245", "20261217000377"],
        }
      )
      assert.deepStrictEqual(
        yield* shownOf(yield* day.recordedAt(7800, "2026-12-17T02:31:03.000Z")),
        {
          _tag: "Recorded",
          fetchedAt: "2026-12-17T02:31:03.000Z",
          until: undefined,
          orders: ["20261217000101", "20261217000245"],
        }
      )
    })
  )

  it.effect(
    "a scrolled page joins the snapshot it continues, past another viewer's Refresh",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* day.fetched(relay, 7800, stockbitPage(true), "1 second")
        yield* day.fetched(
          relay,
          7800,
          laterPage([{ number: "20261217000101", queue: 1 }]),
          "1 second"
        )
        yield* day.fetched(
          relay,
          7800,
          laterPage([{ number: "20261217000377", queue: 3 }]),
          "1 second",
          "20261217000245"
        )
        const [first, second] = yield* Effect.all([
          Effect.flatMap(
            day.recordedAt(7800, "2026-12-17T02:30:01.000Z"),
            shownOf
          ),
          Effect.flatMap(
            day.recordedAt(7800, "2026-12-17T02:30:05.000Z"),
            shownOf
          ),
        ])
        assert.deepStrictEqual(first, {
          _tag: "Recorded",
          fetchedAt: "2026-12-17T02:30:01.000Z",
          until: "2026-12-17T02:30:02.000Z",
          orders: ["20261217000101", "20261217000245", "20261217000377"],
        })
        assert.deepStrictEqual(second, {
          _tag: "Recorded",
          fetchedAt: "2026-12-17T02:30:02.000Z",
          until: undefined,
          orders: ["20261217000101"],
        })
      })
  )

  it.effect("a refused page records nothing", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      const fiber = yield* day.ask(7800)
      const request = (yield* day.requests(relay)).at(-1)!
      yield* day.page(relay, request.requestId, "<html>challenge</html>")
      assert.strictEqual((yield* Fiber.join(fiber)).status, 502)
      assert.deepStrictEqual(
        yield* shownOf(yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")),
        { _tag: "NotRecorded", until: undefined }
      )
    })
  )

  it.effect("a sealed day answers its recorded Order queues for good", () =>
    Effect.gen(function* () {
      const sql = memorySql()
      const live = yield* tradingDay(DAY, "2026-12-17T02:30:00.000Z", sql)
      const relay = yield* live.connect
      yield* live.stockbitAlive(relay)
      yield* live.fetched(relay, 7800, stockbitPage(false), "1 second")
      // The day sealed, read the next morning.
      sql.exec(
        "INSERT OR REPLACE INTO facts VALUES ('sealed', '2026-12-17T10:00:00.000Z')"
      )
      sql.exec("INSERT OR REPLACE INTO facts VALUES ('tape-source', 'relay')")
      const sealed = yield* tradingDay(DAY, "2026-12-18T01:00:00.000Z", sql)
      const response = yield* sealed.recordedAt(
        7800,
        "2026-12-17T09:00:00.000Z"
      )
      assert.strictEqual(
        response.headers.get("Cache-Control"),
        "private, max-age=31536000, immutable"
      )
      assert.deepStrictEqual(yield* shownOf(response), {
        _tag: "Recorded",
        fetchedAt: "2026-12-17T02:30:01.000Z",
        until: undefined,
        orders: ["20261217000101", "20261217000245"],
      })
    })
  )

  it.effect("a page that comes after the day sealed records nothing", () =>
    Effect.gen(function* () {
      // A relay day's object, started again five seconds before its seal
      // at 17:00 WIB: a page asked then is still awaited at the seal.
      const sql = memorySql()
      yield* tradingDay(DAY, "2026-12-17T09:59:55.000Z", sql)
      sql.exec("INSERT OR REPLACE INTO facts VALUES ('tape-source', 'relay')")
      const day = yield* tradingDay(DAY, "2026-12-17T09:59:55.000Z", sql)
      const relay = yield* day.connect
      yield* day.stockbitAlive(relay)
      const fiber = yield* day.ask(7800)
      const request = (yield* day.requests(relay)).at(-1)!
      yield* TestClock.adjust("5 seconds")
      yield* day.alarm
      const sealedAnswer = yield* day.recordedAt(
        7800,
        "2026-12-17T10:00:00.000Z"
      )
      assert.strictEqual(
        sealedAnswer.headers.get("Cache-Control"),
        "private, max-age=31536000, immutable"
      )
      assert.deepStrictEqual(yield* shownOf(sealedAnswer), {
        _tag: "NotRecorded",
        until: undefined,
      })
      // The page asked before the seal comes up after it.
      yield* day.page(relay, request.requestId, stockbitPage(false))
      assert.deepStrictEqual(
        yield* shownOf(yield* day.recordedAt(7800, "2026-12-17T10:00:00.000Z")),
        { _tag: "NotRecorded", until: undefined }
      )
      // Its viewer is answered as a refused fetch: the day keeps no
      // answer it didn't record.
      assert.strictEqual((yield* Fiber.join(fiber)).status, 502)
    })
  )

  it.effect(
    "a scrolled page that comes after the day sealed records nothing",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* tradingDay(DAY, "2026-12-17T09:59:54.000Z", sql)
        sql.exec("INSERT OR REPLACE INTO facts VALUES ('tape-source', 'relay')")
        const day = yield* tradingDay(DAY, "2026-12-17T09:59:54.000Z", sql)
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* day.fetched(relay, 7800, stockbitPage(true), "1 second")
        // A scroll from its last page, asked before the seal.
        const fiber = yield* day.ask(7800, "20261217000245")
        const request = (yield* day.requests(relay)).at(-1)!
        yield* TestClock.adjust("5 seconds")
        yield* day.alarm
        yield* day.page(
          relay,
          request.requestId,
          laterPage([{ number: "20261217000377", queue: 3 }])
        )
        assert.strictEqual((yield* Fiber.join(fiber)).status, 502)
        assert.deepStrictEqual(
          yield* shownOf(
            yield* day.recordedAt(7800, "2026-12-17T10:00:00.000Z")
          ),
          {
            _tag: "Recorded",
            fetchedAt: "2026-12-17T09:59:55.000Z",
            until: undefined,
            orders: ["20261217000101", "20261217000245"],
          }
        )
      })
  )
})

// `count` Stockbit pages after a first page ending at order `20261217000245`,
// each of one open buy that the next page continues from.
const laterPages = (count: number) =>
  Array.from({ length: count }, (_, k) => ({
    cursor: k === 0 ? "20261217000245" : `2026121700100${k - 1}`,
    body: laterPage([{ number: `2026121700100${k}`, queue: 3 + k }], true),
  }))

// A first page of `count` open buys.
const pageOf = (count: number) =>
  laterPage(
    Array.from({ length: count }, (_, k) => ({
      number: `202612170${String(k).padStart(5, "0")}`,
      queue: k + 1,
    }))
  )

describe("how much a level records", () => {
  it.effect(
    "a page longer than the relay asks for answers a failed fetch and records nothing",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const full = yield* day.fetched(
          relay,
          7800,
          pageOf(ORDER_QUEUE_PAGE_SIZE),
          "1 second"
        )
        assert.strictEqual(full.status, 200)
        const longer = yield* day.fetched(
          relay,
          7825,
          pageOf(ORDER_QUEUE_PAGE_SIZE + 1),
          "1 second"
        )
        assert.strictEqual(longer.status, 502)
        assert.deepStrictEqual(
          yield* shownOf(
            yield* day.recordedAt(7825, "2026-12-17T08:00:00.000Z")
          ),
          { _tag: "NotRecorded", until: undefined }
        )
      })
  )

  it.effect(
    "a snapshot keeps its first 10 pages; a page past them answers but isn't recorded",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        yield* day.fetched(relay, 7800, stockbitPage(true), "1 second")
        for (const { cursor, body } of laterPages(10)) {
          const response = yield* day.fetched(
            relay,
            7800,
            body,
            "1 millis",
            cursor
          )
          assert.strictEqual(response.status, 200)
        }
        const shown = yield* shownOf(
          yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
        )
        // The first page's 2 orders and 9 pages' one each.
        assert.isTrue(shown._tag === "Recorded")
        if (shown._tag !== "Recorded") return
        assert.lengthOf(shown.orders, 11)
        assert.strictEqual(shown.orders.at(-1), "20261217001008")
      })
  )

  it.effect(
    "a level keeps 20 snapshots: a later Refresh replaces the newest",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        // Fetched at 02:30:01, 02:30:02, … 02:30:21.
        for (let k = 0; k < 21; k++)
          yield* day.fetched(relay, 7800, stockbitPage(false), "1 second")
        const at = (second: number) =>
          Effect.flatMap(
            day.recordedAt(
              7800,
              `2026-12-17T02:30:${String(second).padStart(2, "0")}.000Z`
            ),
            shownOf
          )
        assert.deepStrictEqual(
          [
            (yield* at(1)).fetchedAt,
            (yield* at(19)).fetchedAt,
            (yield* at(20)).fetchedAt,
            (yield* at(21)).fetchedAt,
          ],
          [
            "2026-12-17T02:30:01.000Z",
            "2026-12-17T02:30:19.000Z",
            "2026-12-17T02:30:19.000Z",
            "2026-12-17T02:30:21.000Z",
          ]
        )
        assert.strictEqual((yield* at(20)).until, "2026-12-17T02:30:21.000Z")
      })
  )
})

// A status Stockbit may send that the day doesn't know: its row doesn't read.
const UNKNOWN = "ORDER_STATUS_SOMETHING_NEW"

describe("rows that don't read", () => {
  it.effect(
    "a page none of whose rows read still pages on from its last row, and a page after it joins its snapshot",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const first = yield* answerOf(
          yield* day.fetched(
            relay,
            7800,
            laterPage(
              Array.from({ length: ORDER_QUEUE_PAGE_SIZE }, (_, k) => ({
                number: `202612170${String(k).padStart(5, "0")}`,
                queue: k + 1,
                status: UNKNOWN,
              })),
              true
            ),
            "1 second"
          )
        )
        assert.strictEqual(first._tag, "Fetched")
        if (first._tag !== "Fetched") return
        assert.deepStrictEqual(first.orders, [])
        assert.strictEqual(first.next, "20261217000099")
        assert.strictEqual(first.unread, ORDER_QUEUE_PAGE_SIZE)
        yield* day.fetched(
          relay,
          7800,
          laterPage([{ number: "20261217000377", queue: 101 }]),
          "1 second",
          "20261217000099"
        )
        const recorded = yield* answerOf(
          yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
        )
        assert.strictEqual(recorded._tag, "Recorded")
        if (recorded._tag !== "Recorded") return
        assert.deepStrictEqual(
          recorded.orders.map((order): string => order.orderNumber),
          ["20261217000377"]
        )
        assert.strictEqual(recorded.unread, ORDER_QUEUE_PAGE_SIZE)
      })
  )

  it.effect(
    "a page whose last row doesn't read pages on from that row, not the last one that read",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const first = yield* answerOf(
          yield* day.fetched(
            relay,
            7800,
            laterPage(
              [
                { number: "20261217000101", queue: 1 },
                { number: "20261217000245", queue: 2 },
                { number: "20261217000300", queue: 3, status: UNKNOWN },
              ],
              true
            ),
            "1 second"
          )
        )
        assert.strictEqual(first._tag, "Fetched")
        if (first._tag !== "Fetched") return
        assert.deepStrictEqual(
          first.orders.map((order): string => order.orderNumber),
          ["20261217000101", "20261217000245"]
        )
        assert.strictEqual(first.next, "20261217000300")
        assert.strictEqual(first.unread, 1)
        yield* day.fetched(
          relay,
          7800,
          laterPage([{ number: "20261217000377", queue: 4 }]),
          "1 second",
          "20261217000300"
        )
        // A page after the last row that read starts at order 300 again:
        // it isn't the snapshot's continuation.
        yield* day.fetched(
          relay,
          7800,
          laterPage([{ number: "20261217000300", queue: 3 }]),
          "1 second",
          "20261217000245"
        )
        assert.deepStrictEqual(
          yield* shownOf(
            yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
          ),
          {
            _tag: "Recorded",
            fetchedAt: "2026-12-17T02:30:01.000Z",
            until: undefined,
            orders: ["20261217000101", "20261217000245", "20261217000377"],
          }
        )
      })
  )

  it.effect(
    "a page that says more follow but whose last order number doesn't read answers a failed fetch",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        const relay = yield* day.connect
        yield* day.stockbitAlive(relay)
        const response = yield* day.fetched(
          relay,
          7800,
          laterPage(
            [
              { number: "20261217000101", queue: 1 },
              { number: "not a number!", queue: 2 },
            ],
            true
          ),
          "1 second"
        )
        assert.strictEqual(response.status, 502)
      })
  )

  // Random levels over random pages, some of their rows unreadable in one
  // way or another. An order's Queue lot is either the one worked out from
  // every row Stockbit sent or, behind a row that didn't read, unknown; live
  // pages joined and the recorded snapshot say the same.
  it.effect(
    "a Queue lot is the whole level's or unknown, never short of a row left out",
    () =>
      Effect.gen(function* () {
        let seed = 988
        const below = (n: number) => {
          seed = (seed * 48_271) % 2_147_483_647
          return seed % n
        }
        const BROKEN = [
          { status: UNKNOWN },
          { queue_number: "first" },
          { board_type: "BOARD_TYPE_NEW" },
          { action_type: null },
          { open: "n/a" },
          { time: "soon" },
        ]
        let unknown = 0
        let known = 0
        for (let round = 0; round < 60; round++) {
          const day = yield* tradingDay()
          const relay = yield* day.connect
          yield* day.stockbitAlive(relay)
          const ahead = new Map<string, number>()
          const expected: Array<readonly [string, number | undefined]> = []
          let whole = true
          const level = Array.from({ length: 1 + below(12) }, (_, k) => {
            const side = below(2) === 0 ? "BUY" : "SELL"
            const board = below(3) === 0 ? "CASH" : "REGULAR"
            const open = 1 + below(50)
            const number = `2026121700${String(k + 1).padStart(4, "0")}`
            const broken =
              below(6) === 0 ? BROKEN[below(BROKEN.length)] : undefined
            const line = `${side} ${board}`
            const lots = ahead.get(line) ?? 0
            ahead.set(line, lots + open)
            if (broken === undefined)
              expected.push([number, whole ? lots : undefined])
            else whole = false
            return {
              number,
              queue: k + 1,
              row: {
                action_type: `ACTION_TYPE_${side}`,
                board_type: `BOARD_TYPE_${board}`,
                open,
                ...broken,
              },
            }
          })
          const lotsOf = (orders: OrderQueueOrders) =>
            Effect.map(queueRows(orders), (rows) =>
              rows.map(
                ({ order, queueLot }) => [order.orderNumber, queueLot] as const
              )
            )
          let loaded: OrderQueueOrders = { orders: [] }
          let cursor: string | undefined
          for (let from = 0; from < level.length;) {
            const rows = level.slice(from, from + 1 + below(4))
            from += rows.length
            const page = yield* answerOf(
              yield* day.fetched(
                relay,
                7800,
                laterPage(rows, from < level.length),
                "1 second",
                cursor
              )
            )
            if (page._tag !== "Fetched") return assert.fail(page._tag)
            loaded = yield* joinOrderQueuePage(loaded, page)
            cursor = page.next
          }
          const recorded = yield* answerOf(
            yield* day.recordedAt(7800, "2026-12-17T08:00:00.000Z")
          )
          if (recorded._tag !== "Recorded") return assert.fail(recorded._tag)
          assert.deepStrictEqual(yield* lotsOf(loaded), expected)
          assert.deepStrictEqual(yield* lotsOf(recorded), expected)
          for (const [, lots] of expected)
            if (lots === undefined) unknown++
            else known++
        }
        // The rounds reached both.
        assert.isAbove(unknown, 50)
        assert.isAbove(known, 50)
      })
  )
})
