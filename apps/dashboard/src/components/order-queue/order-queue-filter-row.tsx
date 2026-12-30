import type { ReactNode } from "react"

import { KInput } from "@/components/k/input"
import { KSelect } from "@/components/k/select"

import {
  SIDE_LABEL,
  STATUS_LABEL,
  type OrderQueueFilters,
} from "./order-queue-view"

const SIDES = [
  { value: "all", label: "All" },
  { value: "buy", label: SIDE_LABEL.buy },
  { value: "sell", label: SIDE_LABEL.sell },
] as const

const STATUSES = [
  {
    value: "waiting",
    label: `${STATUS_LABEL.open} + ${STATUS_LABEL.partial}`,
  },
  { value: "open", label: STATUS_LABEL.open },
  { value: "partial", label: STATUS_LABEL.partial },
  { value: "matched", label: STATUS_LABEL.matched },
  { value: "withdrawn", label: STATUS_LABEL.withdrawn },
  { value: "amended", label: STATUS_LABEL.amended },
  { value: "all", label: "All" },
] as const

const BOARDS = [
  { value: "RG", label: "Regular" },
  { value: "TN", label: "Cash" },
  { value: "NG", label: "Negotiated" },
  { value: "all", label: "All" },
] as const

const field = "h-8 tabular-nums"

/**
 * The Order queue's filter row, as Stockbit's: Order ID, Price, From, To,
 * Side, Status and Board, then Broker for orders fetched after the close
 * (`broker`), with `end` (Refresh) last. A new price takes on Enter or when
 * the field loses focus.
 */
export function OrderQueueFilterRow({
  filters,
  onFilters,
  price,
  onPrice,
  broker,
  end,
}: {
  filters: OrderQueueFilters
  // Changes the filters by the fields given.
  onFilters: (filters: Partial<OrderQueueFilters>) => void
  price: number
  onPrice: (price: number) => void
  broker: boolean
  end: ReactNode
}) {
  const commit = (input: HTMLInputElement) => {
    const typed = Number(input.value.replaceAll(/\D/g, ""))
    if (typed > 0 && typed !== price) onPrice(typed)
    else input.value = String(price)
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <KInput
        label="Order ID"
        className="w-28"
        inputClassName={field}
        inputMode="numeric"
        placeholder="Any"
        value={filters.orderId}
        onChange={(event) => onFilters({ orderId: event.target.value })}
      />
      <KInput
        // A new level or a taken price starts the field over.
        key={price}
        label="Price"
        className="w-24"
        inputClassName={field}
        inputMode="numeric"
        defaultValue={String(price)}
        onBlur={(event) => commit(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit(event.currentTarget)
        }}
      />
      <KInput
        label="From"
        type="time"
        className="w-28"
        inputClassName={field}
        value={filters.from}
        onChange={(event) => onFilters({ from: event.target.value })}
      />
      <KInput
        label="To"
        type="time"
        className="w-28"
        inputClassName={field}
        value={filters.to}
        onChange={(event) => onFilters({ to: event.target.value })}
      />
      <KSelect
        label="Side"
        size="xs"
        className="w-24"
        options={SIDES}
        value={filters.side}
        onValueChange={(side) => onFilters({ side })}
      />
      <KSelect
        label="Status"
        size="xs"
        className="w-44"
        options={STATUSES}
        value={filters.status}
        onValueChange={(status) => onFilters({ status })}
      />
      <KSelect
        label="Board"
        size="xs"
        className="w-32"
        options={BOARDS}
        value={filters.board}
        onValueChange={(board) => onFilters({ board })}
      />
      {broker && (
        <KInput
          label="Broker"
          className="w-20"
          inputClassName={field}
          placeholder="Any"
          value={filters.broker}
          onChange={(event) => onFilters({ broker: event.target.value })}
        />
      )}
      <span className="ml-auto">{end}</span>
    </div>
  )
}
