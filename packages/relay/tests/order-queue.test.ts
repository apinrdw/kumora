// The Order queue's messages and its route on the recorded-day path (spec
// apinrdw/kumora#988, ticket #989): the ingest-down request, the ingest-up
// page and the day's answer round trip, and the path names one code and price.
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"

import {
  BrokerCode,
  IngestProtocolVersion,
  OrderQueueCursor,
  OrderQueueRequestId,
  StockCode,
  ViewerProtocolVersion,
  WibDate,
  decodeIngestDown,
  decodeIngestUp,
  decodeOrderQueueAnswer,
  encodeIngestDown,
  encodeIngestUp,
  encodeOrderQueueAnswer,
  recordedDayPath,
  recordedDayRequest,
  type IngestDown,
  type IngestUp,
  type OrderQueueAnswer,
} from "@workspace/relay"

const requestId = OrderQueueRequestId.make(
  "4f1c2e7a-0b9d-4e8f-a1c3-5d6e7f8a9b0c"
)
const code = StockCode.make("SINI")
const day = WibDate.make("2026-12-17")

describe("order queue ingest messages", () => {
  it("bumps the ingest protocol to 2", () => {
    assert.strictEqual(IngestProtocolVersion, 2)
  })

  it.effect("the request goes down with its id, code, price and cursor", () =>
    Effect.gen(function* () {
      const first: IngestDown = {
        _tag: "OrderQueueRequest",
        requestId,
        code,
        price: 7800,
      }
      const next: IngestDown = {
        ...first,
        cursor: OrderQueueCursor.make("2026121700001234567"),
      }
      for (const message of [first, next]) {
        const wire = yield* encodeIngestDown(message)
        assert.deepStrictEqual(yield* decodeIngestDown(wire), message)
      }
    })
  )

  it.effect("the page goes up with the request's id and the raw body", () =>
    Effect.gen(function* () {
      const message: IngestUp = {
        _tag: "OrderQueuePage",
        protocolVersion: IngestProtocolVersion,
        requestId,
        receivedAt: DateTime.makeUnsafe("2026-12-17T02:00:01.500Z"),
        status: 200,
        body: '{"data":{"orders":[]}}',
      }
      const wire = yield* encodeIngestUp(message)
      assert.deepStrictEqual(yield* decodeIngestUp(wire), message)
    })
  )
})

describe("order queue answer", () => {
  it.effect("a fetched page and a not-connected answer round trip", () =>
    Effect.gen(function* () {
      const answers: ReadonlyArray<OrderQueueAnswer> = [
        {
          _tag: "Fetched",
          code,
          price: 7800,
          fetchedAt: DateTime.makeUnsafe("2026-12-17T02:00:01.500Z"),
          next: OrderQueueCursor.make("2026121700001234570"),
          unread: 2,
          readThrough: 1,
          marketOpen: true,
          orders: [
            {
              orderNumber: OrderQueueCursor.make("2026121700001234567"),
              orderId: "1234567",
              queue: 1,
              time: DateTime.makeUnsafe("2026-12-17T01:59:00.000Z"),
              side: "buy",
              price: 7800,
              status: "partial",
              open: 40,
              lot: 57,
              board: "RG",
            },
          ],
        },
        // After the close: each order with its broker code.
        {
          _tag: "Fetched",
          code,
          price: 7800,
          fetchedAt: DateTime.makeUnsafe("2026-12-17T09:30:01.500Z"),
          marketOpen: false,
          orders: [
            {
              orderNumber: OrderQueueCursor.make("2026121700001234567"),
              orderId: "1234567",
              queue: 1,
              time: DateTime.makeUnsafe("2026-12-17T01:59:00.000Z"),
              side: "buy",
              price: 7800,
              status: "open",
              open: 40,
              lot: 57,
              board: "RG",
              broker: BrokerCode.make("YP"),
            },
          ],
        },
        {
          _tag: "NotConnected",
          since: DateTime.makeUnsafe("2026-12-17T01:30:00.000Z"),
        },
        { _tag: "NotConnected" },
        {
          _tag: "Recorded",
          code,
          price: 7800,
          fetchedAt: DateTime.makeUnsafe("2026-12-17T02:00:01.500Z"),
          until: DateTime.makeUnsafe("2026-12-17T02:10:00.000Z"),
          unread: 3,
          readThrough: 12,
          marketOpen: true,
          orders: [],
        },
        {
          _tag: "Recorded",
          code,
          price: 7800,
          fetchedAt: DateTime.makeUnsafe("2026-12-17T02:00:01.500Z"),
          marketOpen: false,
          orders: [],
        },
        {
          _tag: "NotRecorded",
          until: DateTime.makeUnsafe("2026-12-17T02:00:01.500Z"),
        },
        { _tag: "NotRecorded" },
      ]
      for (const answer of answers) {
        const wire = yield* encodeOrderQueueAnswer(answer)
        assert.deepStrictEqual(yield* decodeOrderQueueAnswer(wire), answer)
      }
    })
  )
})

describe("a page stored before a field was removed", () => {
  it.effect("still reads, without the field (ADR 0033)", () =>
    Effect.gen(function* () {
      const page = {
        _tag: "Fetched",
        code,
        price: 7800,
        fetchedAt: 1_797_472_801_500,
        marketOpen: true,
        orders: [],
      }
      assert.deepStrictEqual(
        yield* decodeOrderQueueAnswer(
          JSON.stringify({ ...page, hasNextPage: true })
        ),
        yield* decodeOrderQueueAnswer(JSON.stringify(page))
      )
    })
  )
})

describe("order queue path", () => {
  it.effect("names the day, the code and the price, and a cursor", () =>
    Effect.gen(function* () {
      const first = yield* recordedDayPath(day, {
        _tag: "OrderQueue",
        code,
        price: 7800,
      })
      assert.strictEqual(
        first,
        "/market-live/days/2026-12-17/order-queue/SINI?price=7800"
      )
      const resources = [
        { _tag: "OrderQueue" as const, code, price: 7800 },
        {
          _tag: "OrderQueue" as const,
          code,
          price: 50,
          cursor: OrderQueueCursor.make("2026121700001234567"),
        },
      ]
      for (const resource of resources) {
        const path = yield* recordedDayPath(day, resource)
        const url = new URL(path, "https://kumora.invalid")
        assert.deepStrictEqual(
          yield* recordedDayRequest(url),
          Option.some({ date: day, resource })
        )
      }
    })
  )

  it.effect(
    "a replay time names the recorded Order queue, its path versioned",
    () =>
      Effect.gen(function* () {
        const resource = {
          _tag: "OrderQueue" as const,
          code,
          price: 7800,
          at: DateTime.makeUnsafe("2026-12-17T03:00:00.000Z"),
        }
        const path = yield* recordedDayPath(day, resource)
        assert.strictEqual(
          path,
          `/market-live/days/2026-12-17/order-queue/SINI?price=7800&at=1797476400000&v=${ViewerProtocolVersion}`
        )
        assert.deepStrictEqual(
          yield* recordedDayRequest(new URL(path, "https://kumora.invalid")),
          Option.some({ date: day, resource })
        )
        assert.isTrue(
          Option.isNone(
            yield* recordedDayRequest({
              pathname: "/market-live/days/2026-12-17/order-queue/SINI",
              search: "?price=7800&at=soon",
            })
          )
        )
      })
  )

  it.effect("a price that is not a whole positive number names nothing", () =>
    Effect.gen(function* () {
      for (const search of [
        "",
        "?price=",
        "?price=0",
        "?price=7.5",
        "?price=x",
      ])
        assert.isTrue(
          Option.isNone(
            yield* recordedDayRequest({
              pathname: "/market-live/days/2026-12-17/order-queue/SINI",
              search,
            })
          )
        )
    })
  )
})
