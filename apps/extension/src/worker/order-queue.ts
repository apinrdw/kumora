// The relay's side of the Order queue (spec apinrdw/kumora#988): a trading
// day's OrderQueueRequest is fetched from Stockbit's REST route through the
// Stockbit tab, and the raw body goes up with the request's id. The Worker
// decodes it, as it does backfill pages.
import {
  IngestProtocolVersion,
  ORDER_QUEUE_PAGE_SIZE,
  ORDER_QUEUE_WAIT,
  type IngestUp,
  type OrderQueueRequest,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"

import type { RequestingTab } from "./pacer.ts"
import { bearerFetch } from "./stockbit.ts"

// Stockbit's Order Queue route, as its web bundle calls it (v3.60.0, chunk
// 66629 module 4746).
const ORDER_QUEUE_URL = "https://exodus.stockbit.com/order-trade/order-queue"

// The whole level: every side, board and status, first in line on top, a
// page of ORDER_QUEUE_PAGE_SIZE. The page filters and sorts. Queue lots and
// the snapshots a day records hold only for a whole level in queue order.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
const wholeLevel = (message: OrderQueueRequest) =>
  Effect.sync(() => {
    const query = new URLSearchParams({
      stock_code: message.code,
      price: String(message.price),
      action_type: "ACTION_TYPE_ALL",
      board_type: "BOARD_TYPE_ALL",
      order_status: "ORDER_STATUS_ALL",
      limit: String(ORDER_QUEUE_PAGE_SIZE),
      sort_by: "SORT_BY_QUEUE",
      sort_direction: "SORT_DIRECTION_ASC",
    })
    if (message.cursor !== undefined)
      query.set("last_exchange_order_number", message.cursor)
    return `${ORDER_QUEUE_URL}?${query}`
  })

export const makeOrderQueue = Effect.fnUntraced(function* (options: {
  // The Stockbit tab, paced at the Order queue's priority.
  readonly stockbit: RequestingTab
  readonly publish: (message: IngestUp) => Effect.Effect<unknown>
}) {
  // Each request runs on its own, so the target's socket keeps reading.
  const scope = yield* Effect.scope

  // Decision: on-demand fetches ride the ingest socket with a request id
  // (packages/relay/docs/adr/0035-on-demand-fetches-ride-the-ingest-socket-with-a-request-id.md)
  const answer = Effect.fnUntraced(function* (message: OrderQueueRequest) {
    const fetched = yield* bearerFetch(
      options.stockbit,
      yield* wholeLevel(message)
    )
    // No answer (signed out, no tab, timed out) still answers the request,
    // so the day says so at once rather than at its timeout.
    yield* options.publish({
      _tag: "OrderQueuePage",
      protocolVersion: IngestProtocolVersion,
      requestId: message.requestId,
      receivedAt: yield* DateTime.now,
      status: Option.match(fetched, {
        onNone: () => 0,
        onSome: (received) => received.status,
      }),
      body: Option.match(fetched, {
        onNone: () => "",
        onSome: (received) => received.body,
      }),
    })
  })

  // A request the day stopped waiting for is dropped wherever it is: one
  // still queued in the pacer (a throttle's five minutes) leaves it
  // without calling Stockbit, so stale clicks never run ahead of fresh ones
  // and backfill.
  const request = (message: OrderQueueRequest) =>
    Effect.asVoid(
      Effect.forkIn(
        Effect.catchCause(
          Effect.timeoutOption(answer(message), ORDER_QUEUE_WAIT),
          (cause) => Effect.logError("Order queue fetch failed", cause)
        ),
        scope
      )
    )

  return { request }
})
