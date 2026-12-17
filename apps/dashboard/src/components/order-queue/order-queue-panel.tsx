import { IconRefresh, IconX } from "@tabler/icons-react"
import { clientRuntime } from "@workspace/client"
import type { OrderQueueAnswer, QueueOrder, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useCallback, useEffect, useState, type ReactNode } from "react"

import { KButton, KIconButton } from "@/components/k"
import { signInAgain } from "@/components/market-live/sign-in-again"
import { plain, tapeTime } from "@/lib/format"

// The level a viewer clicked in the order book ladder.
export interface OrderQueueLevel {
  readonly side: "bid" | "offer"
  readonly price: number
}

// Asks for one code's Order queue at one price: none when the day has none.
export type OrderQueueLoad = (
  code: StockCode,
  price: number
) => Effect.Effect<Option.Option<OrderQueueAnswer>, unknown, HttpClient>

type Shown =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Answered"; readonly answer: OrderQueueAnswer }
  | { readonly _tag: "Failed" }
  | { readonly _tag: "NotRecorded" }

// The level's Order queue as last loaded, and whether a load is running. A
// new level starts over; a refresh keeps the last answer shown until the
// next one lands.
function useOrderQueue(code: StockCode, price: number, load: OrderQueueLoad) {
  // How many times the viewer asked again (Refresh, Try again).
  const [asked, setAsked] = useState(0)
  // The last load's answer, by the level and the ask it answered.
  const [answered, setAnswered] = useState<{
    readonly level: string
    readonly ask: string
    readonly shown: Shown
  }>()
  const level = `${code} ${price}`
  const ask = `${level} ${asked}`
  useEffect(() => {
    const settle = (shown: Shown) =>
      Effect.sync(() =>
        setAnswered({
          level: `${code} ${price}`,
          ask: `${code} ${price} ${asked}`,
          shown,
        })
      )
    // A 401 sends the visitor to sign in; any other failure is shown.
    const fiber = clientRuntime.runFork(
      load(code, price).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            Predicate.isTagged(error, "SignInRequired")
              ? signInAgain
              : settle({ _tag: "Failed" }),
          onSuccess: Option.match({
            onNone: () => settle({ _tag: "NotRecorded" }),
            onSome: (answer) => settle({ _tag: "Answered", answer }),
          }),
        })
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [code, price, load, asked])
  const refresh = useCallback(() => setAsked((count) => count + 1), [])
  return {
    shown:
      answered?.level === level
        ? answered.shown
        : ({ _tag: "Loading" } as const),
    loading: answered?.ask !== ask,
    refresh,
  }
}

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

// An order still resting: open, or partly matched with lots left.
const resting = (order: QueueOrder) =>
  order.status === "open" || order.status === "partial"

// Each order's queue lot, in queue order: the open lots of the resting orders
// ahead of it. The first in line has none.
const queueLots = (orders: ReadonlyArray<QueueOrder>) => {
  let ahead = 0
  return orders.map((order) => {
    const lot = ahead
    if (resting(order)) ahead += order.open
    return lot
  })
}

const figure = (n: number) => Effect.runSync(plain(n))
const clock = (at: DateTime.Utc) =>
  Effect.runSync(tapeTime(DateTime.toEpochMillis(at)))

const COLUMNS = [
  "Queue",
  "Time",
  "Action",
  "Price",
  "Status",
  "Open",
  "Lot",
  "Queue lot",
  "Board",
  "Order ID",
] as const

function QueueTable({ orders }: { orders: ReadonlyArray<QueueOrder> }) {
  const lots = queueLots(orders)
  return (
    // The table scrolls sideways in its own frame, never the page.
    <div className="overflow-x-auto">
      <table className="w-full text-[12px] whitespace-nowrap tabular-nums">
        <thead className="text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
          <tr className="h-6">
            {COLUMNS.map((column) => (
              <th
                key={column}
                scope="col"
                className="px-2 text-right font-medium first:text-left"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orders.map((order, index) => (
            <tr
              key={order.orderNumber}
              className="h-[22px] border-t border-border/40"
            >
              <td className="px-2 text-left text-muted-foreground">
                {figure(order.queue)}
              </td>
              <td className="px-2 text-right">{clock(order.time)}</td>
              <td className={cn("px-2 text-right", SIDE_TONE[order.side])}>
                {SIDE[order.side]}
              </td>
              <td className="px-2 text-right">{figure(order.price)}</td>
              <td className={cn("px-2 text-right", STATUS_TONE[order.status])}>
                {STATUS[order.status]}
              </td>
              <td className="px-2 text-right font-semibold">
                {figure(order.open)}
              </td>
              <td className="px-2 text-right">{figure(order.lot)}</td>
              <td className="px-2 text-right text-muted-foreground">
                {figure(lots[index] ?? 0)}
              </td>
              <td className="px-2 text-right">{order.board}</td>
              <td className="px-2 text-right text-muted-foreground">
                {order.orderId}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center text-[13px] text-muted-foreground">
      {children}
    </div>
  )
}

function QueueBody({
  shown,
  price,
  retry,
  replayed,
}: {
  shown: Shown
  price: number
  retry: () => void
  replayed: boolean
}) {
  switch (shown._tag) {
    case "Loading":
      return <Note>{replayed ? "Loading…" : "Fetching from Stockbit…"}</Note>
    case "NotRecorded":
      return <Note>Not recorded</Note>
    case "Failed":
      return (
        <Note>
          <p>The Order queue didn't load: Stockbit didn't answer in time.</p>
          <KButton variant="secondary" size="sm" onClick={retry}>
            Try again
          </KButton>
        </Note>
      )
    case "Answered": {
      const { answer } = shown
      if (answer._tag === "NotRecorded") return <Note>Not recorded</Note>
      if (answer._tag === "NotConnected")
        return (
          <Note>
            <p>Stockbit isn't connected.</p>
            <p>
              {answer.lastSeen === undefined
                ? "Not seen today."
                : `Last seen ${clock(answer.lastSeen)}.`}
            </p>
          </Note>
        )
      if (answer.orders.length === 0)
        return <Note>No orders at {figure(price)}.</Note>
      return <QueueTable orders={answer.orders} />
    }
  }
}

// How long before the replay time a recorded snapshot was fetched. Only a
// replay at the close reads one fetched after it.
const ageOf = (fetchedAt: DateTime.Utc, replayAt: number) => {
  const ms = replayAt - DateTime.toEpochMillis(fetchedAt)
  if (ms < 0) return "after the close"
  const minutes = Math.floor(ms / 60_000)
  return `${minutes < 1 ? "under 1" : figure(minutes)} min before the replay time`
}

// Where the shown answer came from and when.
const freshnessOf = (shown: Shown, replayAt: number | undefined) => {
  if (shown._tag !== "Answered") return undefined
  const { answer } = shown
  if (answer._tag === "Fetched")
    return `Stockbit · fetched ${clock(answer.fetchedAt)}`
  if (answer._tag === "Recorded" && replayAt !== undefined)
    return `Recorded · fetched ${clock(answer.fetchedAt)}, ${ageOf(answer.fetchedAt, replayAt)}`
  return undefined
}

/**
 * One level's Order queue: the single orders queued at `level`'s price,
 * first in line on top, as `load` answers them, with their source and fetch
 * time, Refresh and Close. Replayed at `replayAt` on a recorded day, it shows
 * the snapshot's age and no Refresh. It fills the frame it is put in: below
 * the order book here, or a dialog's body.
 */
export function OrderQueuePanel({
  code,
  level,
  load,
  onClose,
  replayAt,
}: {
  code: StockCode
  level: OrderQueueLevel
  load: OrderQueueLoad
  onClose: () => void
  replayAt?: number | undefined
}) {
  const { shown, loading, refresh } = useOrderQueue(code, level.price, load)
  const freshness = freshnessOf(shown, replayAt)
  return (
    <section aria-label="Order queue" className="flex min-w-0 flex-col gap-2">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="text-sm font-semibold">Order queue</h2>
        <span className="text-sm font-bold">{code}</span>
        <span
          className={cn(
            "text-[12px] font-semibold tabular-nums",
            level.side === "bid" ? "text-up" : "text-down"
          )}
        >
          {level.side === "bid" ? "Bid" : "Offer"} {figure(level.price)}
        </span>
        {freshness !== undefined && (
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {freshness}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {replayAt === undefined && (
            <KButton
              variant="ghost"
              size="sm"
              icon={IconRefresh}
              loading={loading && shown._tag !== "Loading"}
              disabled={loading}
              onClick={refresh}
            >
              Refresh
            </KButton>
          )}
          <KIconButton
            icon={IconX}
            label="Close Order queue"
            size="sm"
            onClick={onClose}
          />
        </span>
      </header>
      <QueueBody
        shown={shown}
        price={level.price}
        retry={refresh}
        replayed={replayAt !== undefined}
      />
    </section>
  )
}
