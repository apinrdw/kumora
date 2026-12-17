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
}

// What a clicked level opens on: its side, its open orders, the Regular board.
export const filtersFor = (side: "bid" | "offer"): OrderQueueFilters => ({
  orderId: "",
  from: "",
  to: "",
  side: side === "bid" ? "buy" : "sell",
  status: "open",
  board: "RG",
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
  return rows.filter(({ order }) => {
    const time = wibClock(order.time)
    return (
      (filters.side === "all" || order.side === filters.side) &&
      STATUS_SHOWS[filters.status](order) &&
      (filters.board === "all" || order.board === filters.board) &&
      order.orderId.includes(id) &&
      time >= filters.from &&
      (filters.to === "" || time.slice(0, filters.to.length) <= filters.to)
    )
  })
}
