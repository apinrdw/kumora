// The relay's side of the Order queue (spec apinrdw/kumora#988, ticket #989):
// a trading day's OrderQueueRequest is fetched from Stockbit's REST route
// through the Stockbit tab, with the tab's bearer, and its raw body goes up
// with the request's id.
import { assert, describe, it } from "@effect/vitest"
import {
  OrderQueueCursor,
  OrderQueueRequestId,
  StockCode,
  type IngestUp,
  type OrderQueueRequest,
} from "@workspace/relay"
import { Effect, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"

import type { Answer, TabRequest } from "../src/worker/broker.ts"
import { makeOrderQueue } from "../src/worker/order-queue.ts"
import { makePacer } from "../src/worker/pacer.ts"

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value)).replaceAll("=", "")
// The Stockbit tab's access token: a JWT naming user 7.
const TOKEN = `${base64Url({ alg: "HS256" })}.${base64Url({ data: { uid: 7 } })}.sig`

const BODY = '{"data":{"orders":[],"pagination":{"has_next_page":false}}}'

// The Stockbit tab: signed in unless `signedOut`, answering each fetch with
// `answer`, keeping every request.
const fakeTab = (
  options: { readonly signedOut?: boolean; readonly answer?: Answer } = {}
) => {
  const requests: Array<TabRequest> = []
  const answer = (asked: TabRequest) =>
    Effect.sync(() => {
      requests.push(asked)
      if (asked._tag === "cookie")
        return options.signedOut === true
          ? Option.none<Answer>()
          : Option.some<Answer>({
              _tag: "answer",
              id: 0,
              status: 200,
              body: encodeURIComponent(JSON.stringify({ token: TOKEN })),
            })
      return Option.some<Answer>(
        options.answer ?? { _tag: "answer", id: 0, status: 200, body: BODY }
      )
    })
  return { requests, request: answer, awaitAnswer: answer }
}

const START = Date.parse("2026-12-17T02:30:00.000Z")

// The relay's Order queue on a paced Stockbit tab; `stoppedUntil`, a
// throttle that stopped the site until then (epoch ms).
const harness = Effect.fnUntraced(function* (
  tab: ReturnType<typeof fakeTab>,
  stoppedUntil?: number
) {
  yield* TestClock.setTime(START)
  const published: Array<IngestUp> = []
  const pacer = yield* makePacer({
    feed: "Stockbit",
    tab,
    ...(stoppedUntil === undefined ? {} : { stoppedUntil }),
  })
  const paced = yield* Effect.forkChild(pacer.run)
  const orderQueue = yield* makeOrderQueue({
    stockbit: pacer.tab("order-queue"),
    publish: (message) => Effect.sync(() => published.push(message)),
  })
  const ask = Effect.fnUntraced(function* (
    message: Omit<OrderQueueRequest, "_tag">
  ) {
    yield* orderQueue.request({ _tag: "OrderQueueRequest", ...message })
    // The request's fiber starts before the clock moves on.
    yield* TestClock.adjust("0 millis")
    yield* TestClock.adjust("1 second")
  })
  const fetched = () =>
    tab.requests.flatMap((request) =>
      request._tag === "fetch" ? [request] : []
    )
  return {
    ask,
    published,
    fetched,
    backfill: pacer.tab("backfill"),
    stop: Fiber.interrupt(paced),
  }
})

const requestId = OrderQueueRequestId.make("req-1")
const SINI = StockCode.make("SINI")

describe("the relay's Order queue", () => {
  it.effect(
    "fetches the whole level through the tab and sends the body up",
    () =>
      Effect.gen(function* () {
        const tab = fakeTab()
        const relay = yield* harness(tab)
        yield* relay.ask({ requestId, code: SINI, price: 7800 })
        const [call, ...more] = relay.fetched()
        assert.strictEqual(more.length, 0)
        const url = new URL(call!.url)
        assert.strictEqual(
          `${url.origin}${url.pathname}`,
          "https://exodus.stockbit.com/order-trade/order-queue"
        )
        assert.deepStrictEqual(Object.fromEntries(url.searchParams), {
          stock_code: "SINI",
          price: "7800",
          action_type: "ACTION_TYPE_ALL",
          board_type: "BOARD_TYPE_ALL",
          order_status: "ORDER_STATUS_ALL",
          limit: "100",
          sort_by: "SORT_BY_QUEUE",
          sort_direction: "SORT_DIRECTION_ASC",
        })
        assert.strictEqual(call!.headers?.authorization, `Bearer ${TOKEN}`)
        assert.strictEqual(relay.published.length, 1)
        const [page] = relay.published
        assert.strictEqual(page?._tag, "OrderQueuePage")
        if (page?._tag !== "OrderQueuePage") return
        assert.strictEqual(page.requestId, requestId)
        assert.strictEqual(page.status, 200)
        assert.strictEqual(page.body, BODY)
        yield* relay.stop
      })
  )

  it.effect("asks for the page after a cursor", () =>
    Effect.gen(function* () {
      const tab = fakeTab()
      const relay = yield* harness(tab)
      yield* relay.ask({
        requestId,
        code: SINI,
        price: 50,
        cursor: OrderQueueCursor.make("20261217000245"),
      })
      const url = new URL(relay.fetched()[0]!.url)
      assert.strictEqual(
        url.searchParams.get("last_exchange_order_number"),
        "20261217000245"
      )
      yield* relay.stop
    })
  )

  it.effect("sends a refusal up as it came, to answer the request", () =>
    Effect.gen(function* () {
      const tab = fakeTab({
        answer: { _tag: "answer", id: 0, status: 401, body: "{}" },
      })
      const relay = yield* harness(tab)
      yield* relay.ask({ requestId, code: SINI, price: 7800 })
      const [page] = relay.published
      assert.isTrue(page?._tag === "OrderQueuePage" && page.status === 401)
      yield* relay.stop
    })
  )

  it.effect("signed out, fetches nothing and renews nothing, and says so", () =>
    Effect.gen(function* () {
      const tab = fakeTab({ signedOut: true })
      const relay = yield* harness(tab)
      yield* relay.ask({ requestId, code: SINI, price: 7800 })
      assert.deepStrictEqual(
        tab.requests.map((request) => request._tag),
        ["cookie"]
      )
      const [page] = relay.published
      assert.isTrue(
        page?._tag === "OrderQueuePage" &&
          page.requestId === requestId &&
          page.status === 0
      )
      yield* relay.stop
    })
  )

  it.effect(
    "a request whose wait ended in the pacer's queue never calls Stockbit",
    () =>
      Effect.gen(function* () {
        const tab = fakeTab()
        // A throttle stopped Stockbit for the next five minutes.
        const relay = yield* harness(tab, START + 5 * 60_000)
        yield* relay.ask({ requestId, code: SINI, price: 7800 })
        const backfill = yield* Effect.forkChild(
          relay.backfill.request({
            _tag: "fetch",
            url: "https://backfill",
            headers: {},
          })
        )
        yield* TestClock.adjust("6 minutes")
        assert.deepStrictEqual(
          relay.fetched().map((call) => call.url),
          ["https://backfill"]
        )
        assert.deepStrictEqual(relay.published, [])
        assert.isTrue(Option.isSome(yield* Fiber.join(backfill)))
        yield* relay.stop
      })
  )

  it.effect(
    "a request still in its wait when the pacer lets it go is fetched",
    () =>
      Effect.gen(function* () {
        const tab = fakeTab()
        // The throttle ends 5 seconds after the request comes.
        const relay = yield* harness(tab, START + 5_000)
        yield* relay.ask({ requestId, code: SINI, price: 7800 })
        yield* TestClock.adjust("5 seconds")
        assert.lengthOf(relay.fetched(), 1)
        assert.lengthOf(relay.published, 1)
        yield* relay.stop
      })
  )
})
