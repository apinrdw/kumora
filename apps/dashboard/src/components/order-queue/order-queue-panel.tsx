import { IconRefresh, IconX } from "@tabler/icons-react"
import { clientRuntime } from "@workspace/client"
import type { OrderQueueAnswer, QueueOrder, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import { useCallback, useEffect, useState, type ReactNode } from "react"

import { KButton, KIconButton } from "@/components/k"
import { SortButton } from "@/components/k/data-table"
import { signInAgain } from "@/components/market-live/sign-in-again"

import { QUEUE_COLUMNS, clock, figure } from "./order-queue-columns"
import { OrderQueueFilterRow } from "./order-queue-filter-row"
import { OrderQueueEnd, useOrderQueuePages } from "./order-queue-pages"
import {
  QUEUE_SORT,
  filterRows,
  filtersFor,
  nextSort,
  queueRows,
  sortRows,
  summaryOf,
  type OrderQueueFilters,
  type QueueRow,
  type QueueSort,
} from "./order-queue-view"

// The level a viewer clicked in the order book ladder.
export interface OrderQueueLevel {
  readonly side: "bid" | "offer"
  readonly price: number
}

// Asks for one code's Order queue at one price, the page after `cursor`
// when given: none when the day has none.
export type OrderQueueLoad = (
  code: StockCode,
  price: number,
  cursor?: string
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

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const

function QueueTable({
  rows,
  sort,
  onSort,
  marketOpen,
  children,
}: {
  rows: ReadonlyArray<QueueRow>
  sort: QueueSort
  onSort: (sort: QueueSort) => void
  marketOpen: boolean
  children?: ReactNode
}) {
  const shown = summaryOf(rows)
  const context = { sort, most: shown.largest, marketOpen }
  const columns = QUEUE_COLUMNS.filter(
    (column) => column.shows?.(context) ?? true
  )
  return (
    <>
      <p
        aria-label="Order queue summary"
        className="text-[12px] text-muted-foreground tabular-nums"
      >
        {figure(shown.orders)} {shown.orders === 1 ? "order" : "orders"} shown ·{" "}
        {figure(shown.open)} open lots · largest {figure(shown.largest)} lots
      </p>
      {/* The table scrolls sideways in its own frame, never the page. */}
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] whitespace-nowrap tabular-nums">
          <thead className="text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
            <tr className="h-6">
              {columns.map((column) => {
                const dir = sort.key === column.key ? sort.dir : undefined
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={dir === undefined ? "none" : ARIA_SORT[dir]}
                    className={cn(
                      "px-2 font-medium",
                      column.align === "left" ? "text-left" : "text-right",
                      dir !== undefined && "text-foreground"
                    )}
                  >
                    <SortButton
                      label={column.label}
                      align={column.align}
                      dir={dir}
                      className="uppercase"
                      onClick={() => onSort(nextSort(sort, column.key))}
                    />
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.order.orderNumber}
                className="h-[22px] border-t border-border/40"
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      "px-2",
                      column.align === "left" ? "text-left" : "text-right",
                      column.cellClassName
                    )}
                  >
                    {column.cell(row, context)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {children}
      </div>
    </>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-6 text-center text-[13px] text-muted-foreground">
      {children}
    </div>
  )
}

// The level's orders as the viewer filters and sorts them. Filters and sort
// run over every order loaded, all pages; `end` stays below them, so a view
// the filters empty can still ask for more.
function QueueOrders({
  orders,
  price,
  filters,
  sort,
  onSort,
  marketOpen,
  end,
}: {
  orders: ReadonlyArray<QueueOrder>
  price: number
  filters: OrderQueueFilters
  sort: QueueSort
  onSort: (sort: QueueSort) => void
  marketOpen: boolean
  end?: ReactNode
}) {
  const rows = filterRows(queueRows(orders), filters)
  if (rows.length === 0)
    return (
      <>
        <Note>No orders match the filters at {figure(price)}.</Note>
        {end}
      </>
    )
  return (
    <QueueTable
      rows={sortRows(rows, sort)}
      sort={sort}
      onSort={onSort}
      marketOpen={marketOpen}
    >
      {end}
    </QueueTable>
  )
}

type Answered = Exclude<
  OrderQueueAnswer,
  { _tag: "NotConnected" | "NotRecorded" }
>

// An answer with orders: a fetched page with those loaded after it, or a
// recorded snapshot whole.
function AnsweredOrders({
  answer,
  pages,
  ...view
}: Omit<Parameters<typeof QueueOrders>[0], "orders" | "end" | "marketOpen"> & {
  answer: Answered
  pages: ReturnType<typeof useOrderQueuePages>
}) {
  if (answer.orders.length === 0)
    return <Note>No orders at {figure(view.price)}.</Note>
  return answer._tag === "Fetched" ? (
    <QueueOrders
      {...view}
      orders={pages.orders}
      marketOpen={answer.marketOpen}
      end={<OrderQueueEnd {...pages} />}
    />
  ) : (
    <QueueOrders
      {...view}
      orders={answer.orders}
      marketOpen={answer.marketOpen}
    />
  )
}

function QueueBody({
  shown,
  retry,
  replayed,
  ...view
}: Omit<Parameters<typeof AnsweredOrders>[0], "answer"> & {
  shown: Shown
  retry: () => void
  replayed: boolean
}) {
  if (shown._tag === "Loading")
    return <Note>{replayed ? "Loading…" : "Fetching from Stockbit…"}</Note>
  if (shown._tag === "Failed")
    return (
      <Note>
        <p>The Order queue didn't load: Stockbit didn't answer in time.</p>
        <KButton variant="secondary" size="sm" onClick={retry}>
          Try again
        </KButton>
      </Note>
    )
  const answer =
    shown._tag === "Answered"
      ? shown.answer
      : ({ _tag: "NotRecorded" } as const)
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
  return <AnsweredOrders {...view} answer={answer} />
}

// What the viewer chose to see of the clicked level: its price, which they
// may edit, and the filters. Another level starts over from its defaults.
function useQueueView(level: OrderQueueLevel) {
  const fresh = () => ({
    level,
    price: level.price,
    filters: filtersFor(level.side),
    sort: QUEUE_SORT,
  })
  type View = ReturnType<typeof fresh>
  const [view, setView] = useState(fresh)
  const onLevel = (each: View) =>
    each.level.side === level.side && each.level.price === level.price
      ? each
      : fresh()
  // Each change applies to the latest view, not the one this render saw.
  const change = (patch: (each: View) => Partial<View>) =>
    setView((last) => {
      const each = onLevel(last)
      return { ...each, ...patch(each) }
    })
  return {
    ...onLevel(view),
    setPrice: (price: number) => change(() => ({ price })),
    setFilters: (filters: Partial<OrderQueueFilters>) =>
      change((each) => ({ filters: { ...each.filters, ...filters } })),
    setSort: (sort: QueueSort) => change(() => ({ sort })),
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
  const view = useQueueView(level)
  const { shown, loading, refresh } = useOrderQueue(code, view.price, load)
  const fetched =
    shown._tag === "Answered" && shown.answer._tag === "Fetched"
      ? shown.answer
      : undefined
  const pages = useOrderQueuePages(
    fetched,
    useCallback(
      (cursor: string) => load(code, view.price, cursor),
      [load, code, view.price]
    )
  )
  const freshness = freshnessOf(shown, replayAt)
  // Orders fetched after the close carry broker codes.
  const closed =
    shown._tag === "Answered" &&
    (shown.answer._tag === "Fetched" || shown.answer._tag === "Recorded") &&
    !shown.answer.marketOpen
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
          {level.side === "bid" ? "Bid" : "Offer"} {figure(view.price)}
        </span>
        {freshness !== undefined && (
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {freshness}
          </span>
        )}
        <span className="ml-auto">
          <KIconButton
            icon={IconX}
            label="Close Order queue"
            size="sm"
            onClick={onClose}
          />
        </span>
      </header>
      <OrderQueueFilterRow
        filters={view.filters}
        onFilters={view.setFilters}
        price={view.price}
        onPrice={view.setPrice}
        broker={closed}
        // A recorded snapshot is fixed: nothing to fetch again.
        end={
          replayAt === undefined && (
            <KButton
              variant="secondary"
              size="sm"
              icon={IconRefresh}
              loading={loading && shown._tag !== "Loading"}
              disabled={loading}
              onClick={refresh}
            >
              Refresh
            </KButton>
          )
        }
      />
      <QueueBody
        shown={shown}
        price={view.price}
        filters={view.filters}
        sort={view.sort}
        onSort={view.setSort}
        retry={refresh}
        pages={pages}
        replayed={replayAt !== undefined}
      />
    </section>
  )
}
