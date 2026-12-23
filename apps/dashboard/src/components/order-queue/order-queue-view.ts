// What the Order queue shows of a level's orders (spec apinrdw/kumora#988,
// ticket #990): the browser filters and sorts the whole level the day
// answered, so a recorded snapshot answers any filter later.
import type { OrderQueueOrders, QueueOrder } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { tapeTime } from "@/lib/format"

// One order as the table shows it, with its queue lot: unknown when an order
// ahead of it may have been left out.
export interface QueueRow {
  readonly order: QueueOrder
  readonly queueLot: number | undefined
}

// "waiting" is every order still in line: open, or partly matched.
export type StatusFilter = QueueOrder["status"] | "waiting" | "all"

export interface OrderQueueFilters {
  // Part of an order ID, or empty for any.
  readonly orderId: string
  // Entry time from and to, as "HH:MM" or "HH:MM:SS" WIB, or empty.
  readonly from: string
  readonly to: string
  readonly side: QueueOrder["side"] | "all"
  readonly status: StatusFilter
  readonly board: QueueOrder["board"] | "all"
  // The start of a broker code, any case, or empty for any.
  readonly broker: string
}

// The side of the book a level sits on.
export type LevelSide = "bid" | "offer"

// The orders a level's side holds: buys rest on the bid, sells on the offer.
export const ORDER_SIDE = {
  bid: "buy",
  offer: "sell",
} as const satisfies Record<LevelSide, QueueOrder["side"]>

// An order's side and status as the filters and the table name them.
export const SIDE_LABEL = {
  buy: "Buy",
  sell: "Sell",
} as const satisfies Record<QueueOrder["side"], string>
export const STATUS_LABEL = {
  open: "Open",
  partial: "Partial match",
  matched: "Matched",
  withdrawn: "Withdrawn",
  amended: "Amended",
} as const satisfies Record<QueueOrder["status"], string>

// The orders still in line at a level, whose open lots are its book lots.
const WAITING = new Set<QueueOrder["status"]>(["open", "partial"])

// What a clicked level opens on: its side, its orders still in line, the
// Regular board.
export const filtersFor = (side: LevelSide) =>
  Effect.succeed<OrderQueueFilters>({
    orderId: "",
    from: "",
    to: "",
    side: ORDER_SIDE[side],
    status: "waiting",
    board: "RG",
    broker: "",
  })

// Each order in queue order, with its queue lot: the open lots of the open
// and partly matched orders ahead of it in its own queue, its side on its
// board, over the whole level whatever a filter shows. Past a row that
// didn't read it is unknown: that row's open lots, side and board are.
// Decision: nothing is worked out past an Order queue row that doesn't read
// (packages/relay/docs/adr/0034-nothing-is-worked-out-past-an-order-queue-row-that-doesn-t-read.md)
export const queueRows = ({ orders, unread, readThrough }: OrderQueueOrders) =>
  Effect.sync((): ReadonlyArray<QueueRow> => {
    const known = unread === undefined ? Infinity : (readThrough ?? -Infinity)
    const ahead = new Map<string, number>()
    return [...orders]
      .sort((a, b) => a.queue - b.queue)
      .map((order) => {
        const queue = `${order.side} ${order.board}`
        const queueLot = ahead.get(queue) ?? 0
        if (WAITING.has(order.status)) ahead.set(queue, queueLot + order.open)
        return {
          order,
          queueLot: order.queue <= known ? queueLot : undefined,
        }
      })
  })

// The rows the filters let through. Each status shows its own orders: Open
// the open ones, Partial match the partly matched ones, and Open + Partial
// match both.
export const filterRows = Effect.fnUntraced(function* (
  rows: ReadonlyArray<QueueRow>,
  filters: OrderQueueFilters
) {
  const id = filters.orderId.trim()
  const broker = filters.broker.trim().toUpperCase()
  const kept: Array<QueueRow> = []
  for (const row of rows) {
    const { order } = row
    const time = yield* tapeTime(DateTime.toEpochMillis(order.time))
    if (
      (filters.side === "all" || order.side === filters.side) &&
      (filters.status === "all" ||
        order.status === filters.status ||
        (filters.status === "waiting" && WAITING.has(order.status))) &&
      (filters.board === "all" || order.board === filters.board) &&
      order.orderId.includes(id) &&
      (broker === "" || order.broker?.startsWith(broker) === true) &&
      time >= filters.from &&
      (filters.to === "" || time.slice(0, filters.to.length) <= filters.to)
    )
      kept.push(row)
  }
  return kept
})

// What the table sorts by, as its column keys. Ties keep queue order.
export type SortKey =
  | "queue"
  | "time"
  | "side"
  | "price"
  | "status"
  | "open"
  | "lot"
  | "queueLot"
  | "board"
  | "orderId"
  | "broker"

export interface QueueSort {
  readonly key: SortKey
  readonly dir: "asc" | "desc"
}

// What the Order queue opens on: first in line on top.
export const QUEUE_SORT: QueueSort = { key: "queue", dir: "asc" }

// A sort by queue or by time keeps the queue's order, so Queue and Queue lot
// show only under those, as Stockbit's do.
export const showsQueue = (sort: QueueSort) =>
  Effect.succeed(
    sort.key === "queue" || sort.key === "time" || sort.key === "queueLot"
  )

// The rows in `sort`'s order, either way; ties stay in queue order. A row
// with no broker code sorts last by Broker either way, and one whose Queue
// lot is unknown last by Queue lot.
export const sortRows = (rows: ReadonlyArray<QueueRow>, sort: QueueSort) =>
  Effect.sync(() => {
    const way = sort.dir === "asc" ? 1 : -1
    // Array.sort calls these back, so they compare in place.
    const valueOf = ({ order, queueLot }: QueueRow) => {
      switch (sort.key) {
        case "time":
          return DateTime.toEpochMillis(order.time)
        case "queueLot":
          return queueLot
        case "broker":
          return order.broker
        default:
          return order[sort.key]
      }
    }
    return [...rows].sort((a, b) => {
      const x = valueOf(a)
      const y = valueOf(b)
      const order =
        x === undefined || y === undefined
          ? Number(x === undefined) - Number(y === undefined)
          : way *
            (typeof x === "number" && typeof y === "number"
              ? x - y
              : String(x).localeCompare(String(y), "en", { numeric: true }))
      return order || a.order.queue - b.order.queue
    })
  })

// A click on a column's header: it sorts up, or flips when it already sorts.
export const nextSort = (sort: QueueSort, key: SortKey) =>
  Effect.succeed<QueueSort>({
    key,
    dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc",
  })

// The rows shown, their open lots, and the most open lots of any one.
export const summaryOf = (rows: ReadonlyArray<QueueRow>) =>
  Effect.sync(() => ({
    orders: rows.length,
    open: rows.reduce((sum, { order }) => sum + order.open, 0),
    largest: Math.max(0, ...rows.map(({ order }) => order.open)),
  }))
