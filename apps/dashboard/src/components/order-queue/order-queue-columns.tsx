import type { QueueOrder } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect } from "effect"
import type { ReactNode } from "react"

import { plain, tapeTime } from "@/lib/format"

import {
  showsQueue,
  type QueueRow,
  type QueueSort,
  type SortKey,
} from "./order-queue-view"

export const figure = (n: number) => Effect.runSync(plain(n))
export const clock = (at: DateTime.Utc) =>
  Effect.runSync(tapeTime(DateTime.toEpochMillis(at)))

const SIDE = { buy: "Buy", sell: "Sell" } as const
const SIDE_TONE = { buy: "text-up", sell: "text-down" } as const

const STATUS = {
  open: "Open",
  partial: "Partial match",
  matched: "Matched",
  withdrawn: "Withdrawn",
  amended: "Amended",
} as const satisfies Record<QueueOrder["status"], string>

const STATUS_TONE = {
  open: "text-foreground",
  partial: "text-info",
  matched: "text-muted-foreground",
  withdrawn: "text-muted-foreground line-through",
  amended: "text-warning",
} as const satisfies Record<QueueOrder["status"], string>

// What a column needs besides its row: how the table is sorted, the
// largest open lots shown, which a full open-lot bar stands for, and whether
// the market was open when the orders were fetched.
export interface ColumnContext {
  readonly sort: QueueSort
  readonly most: number
  readonly marketOpen: boolean
}

export interface QueueColumn {
  readonly key: SortKey
  readonly label: string
  readonly align: "left" | "right"
  // Whether the column shows; always when absent.
  readonly shows?: (context: ColumnContext) => boolean
  readonly cellClassName?: string
  readonly cell: (row: QueueRow, context: ColumnContext) => ReactNode
}

// `part` as a percent of `whole`, to a tenth.
const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1_000) / 10 : 0

// An order's open lots over a bar as long as its share of the largest shown.
function OpenBar({ order, most }: { order: QueueOrder; most: number }) {
  return (
    <span className="relative block">
      <i
        aria-hidden
        data-bar
        className={cn(
          "absolute inset-y-0.5 left-0 rounded-xs",
          order.side === "buy" ? "bg-up/20" : "bg-down/20"
        )}
        style={{ width: `${share(order.open, most)}%` }}
      />
      <span className="relative">{figure(order.open)}</span>
    </span>
  )
}

// Stockbit's Order queue columns, in its order. Every one sorts.
export const QUEUE_COLUMNS: ReadonlyArray<QueueColumn> = [
  {
    key: "queue",
    label: "Queue",
    align: "left",
    shows: ({ sort }) => showsQueue(sort),
    cellClassName: "text-muted-foreground",
    cell: ({ order }) => figure(order.queue),
  },
  {
    key: "time",
    label: "Time",
    align: "right",
    cell: ({ order }) => clock(order.time),
  },
  {
    key: "side",
    label: "Action",
    align: "right",
    cell: ({ order }) => (
      <span className={SIDE_TONE[order.side]}>{SIDE[order.side]}</span>
    ),
  },
  {
    key: "price",
    label: "Price",
    align: "right",
    cell: ({ order }) => figure(order.price),
  },
  {
    key: "status",
    label: "Status",
    align: "right",
    cell: ({ order }) => (
      <span className={STATUS_TONE[order.status]}>{STATUS[order.status]}</span>
    ),
  },
  {
    key: "open",
    label: "Open",
    align: "right",
    cellClassName: "font-semibold",
    cell: ({ order }, { most }) => <OpenBar order={order} most={most} />,
  },
  {
    key: "lot",
    label: "Lot",
    align: "right",
    cell: ({ order }) => figure(order.lot),
  },
  {
    key: "queueLot",
    label: "Queue lot",
    align: "right",
    shows: ({ sort }) => showsQueue(sort),
    cellClassName: "text-muted-foreground",
    cell: ({ queueLot }) => figure(queueLot),
  },
  {
    key: "board",
    label: "Board",
    align: "right",
    cell: ({ order }) => order.board,
  },
  {
    key: "orderId",
    label: "Order ID",
    align: "right",
    cellClassName: "text-muted-foreground",
    cell: ({ order }) => order.orderId,
  },
  // Stockbit fills each order's broker code only after the close, so the
  // column shows only for orders fetched then.
  {
    key: "broker",
    label: "Broker",
    align: "right",
    shows: ({ marketOpen }) => !marketOpen,
    cell: ({ order }) => order.broker ?? "—",
  },
]
