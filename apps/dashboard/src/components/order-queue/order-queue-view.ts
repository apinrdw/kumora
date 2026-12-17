// What the Order queue shows of a level's orders (spec apinrdw/kumora#988,
// ticket #990): the browser filters and sorts the whole level the day
// answered, so a recorded snapshot answers any filter later.
import type { QueueOrder } from "@workspace/relay"
import { DateTime } from "effect"

// One order as the table shows it, with its queue lot.
export interface QueueRow {
  readonly order: QueueOrder
  readonly queueLot: number
}

export type StatusFilter = QueueOrder["status"] | "all"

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

// What a clicked level opens on: its side, its open orders, the Regular board.
export const filtersFor = (side: "bid" | "offer"): OrderQueueFilters => ({
  orderId: "",
  from: "",
  to: "",
  side: side === "bid" ? "buy" : "sell",
  status: "open",
  board: "RG",
  broker: "",
})

// An order still resting: open, or partly matched with lots left.
const resting = (order: QueueOrder) =>
  order.status === "open" || order.status === "partial"

// Each order in queue order, with the open lots of the resting orders ahead
// of it, over the whole level whatever a filter shows.
export const queueRows = (
  orders: ReadonlyArray<QueueOrder>
): ReadonlyArray<QueueRow> => {
  let ahead = 0
  return [...orders]
    .sort((a, b) => a.queue - b.queue)
    .map((order) => {
      const queueLot = ahead
      if (resting(order)) ahead += order.open
      return { order, queueLot }
    })
}

// An order's entry time on the WIB wall clock, "HH:MM:SS".
const wibClock = (at: DateTime.Utc) =>
  DateTime.formatIso(DateTime.add(at, { hours: 7 })).slice(11, 19)

// Open shows what rests at the price, as Stockbit's Open filter does.
const STATUS_SHOWS: Record<StatusFilter, (order: QueueOrder) => boolean> = {
  open: resting,
  partial: (order) => order.status === "partial",
  matched: (order) => order.status === "matched",
  withdrawn: (order) => order.status === "withdrawn",
  amended: (order) => order.status === "amended",
  all: () => true,
}

export const filterRows = (
  rows: ReadonlyArray<QueueRow>,
  filters: OrderQueueFilters
) => {
  const id = filters.orderId.trim()
  const broker = filters.broker.trim().toUpperCase()
  return rows.filter(({ order }) => {
    const time = wibClock(order.time)
    return (
      (filters.side === "all" || order.side === filters.side) &&
      STATUS_SHOWS[filters.status](order) &&
      (filters.board === "all" || order.board === filters.board) &&
      order.orderId.includes(id) &&
      (broker === "" || order.broker?.startsWith(broker) === true) &&
      time >= filters.from &&
      (filters.to === "" || time.slice(0, filters.to.length) <= filters.to)
    )
  })
}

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
  sort.key === "queue" || sort.key === "time" || sort.key === "queueLot"

const byNumber =
  (value: (row: QueueRow) => number) => (a: QueueRow, b: QueueRow) =>
    value(a) - value(b)
const byText =
  (value: (row: QueueRow) => string) => (a: QueueRow, b: QueueRow) =>
    value(a).localeCompare(value(b), "en", { numeric: true })

const COMPARE: Record<SortKey, (a: QueueRow, b: QueueRow) => number> = {
  queue: byNumber((row) => row.order.queue),
  time: byNumber((row) => DateTime.toEpochMillis(row.order.time)),
  side: byText((row) => row.order.side),
  price: byNumber((row) => row.order.price),
  status: byText((row) => row.order.status),
  open: byNumber((row) => row.order.open),
  lot: byNumber((row) => row.order.lot),
  queueLot: byNumber((row) => row.queueLot),
  board: byText((row) => row.order.board),
  orderId: byText((row) => row.order.orderId),
  broker: byText((row) => row.order.broker ?? ""),
}

// Rows a key has no value for, which sort last either way.
const MISSING: Partial<Record<SortKey, (row: QueueRow) => boolean>> = {
  broker: (row) => row.order.broker === undefined,
}

// The rows in `sort`'s order, either way; ties stay in queue order.
export const sortRows = (rows: ReadonlyArray<QueueRow>, sort: QueueSort) => {
  const compare = COMPARE[sort.key]
  const missing = MISSING[sort.key] ?? (() => false)
  const way = sort.dir === "asc" ? 1 : -1
  return [...rows].sort(
    (a, b) =>
      Number(missing(a)) - Number(missing(b)) ||
      way * compare(a, b) ||
      a.order.queue - b.order.queue
  )
}

// A click on a column's header: it sorts up, or flips when it already sorts.
export const nextSort = (sort: QueueSort, key: SortKey): QueueSort => ({
  key,
  dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc",
})

// The rows shown, their open lots, and the most open lots of any one.
export const summaryOf = (rows: ReadonlyArray<QueueRow>) => ({
  orders: rows.length,
  open: rows.reduce((sum, { order }) => sum + order.open, 0),
  largest: Math.max(0, ...rows.map(({ order }) => order.open)),
})
