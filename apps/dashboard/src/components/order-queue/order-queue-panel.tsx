import { IconRefresh, IconX } from "@tabler/icons-react"
import type {
  FetchedOrderQueue,
  OrderQueueAnswer,
  OrderQueueCursor,
  OrderQueueOrders,
  OrderQueueSnapshot,
  StockCode,
} from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Fiber, Option, Predicate } from "effect"
import type { HttpClient } from "effect/http/HttpClient"
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"

import { marketRuntime } from "@/components/market-runtime"
import { KButton, KIconButton } from "@/components/k/button"
import { SortButton } from "@/components/k/data-table"
import { signInAgain } from "@/components/sign-in-again"
import { plain, tapeTime } from "@/lib/format"

import { QUEUE_COLUMNS, SIDE_TONE } from "./order-queue-columns"
import { OrderQueueFilterRow } from "./order-queue-filter-row"
import { OrderQueueEnd, useOrderQueuePages } from "./order-queue-pages"
import {
  ORDER_SIDE,
  QUEUE_SORT,
  filterRows,
  filtersFor,
  nextSort,
  queueRows,
  sortRows,
  summaryOf,
  type LevelSide,
  type OrderQueueFilters,
  type QueueRow,
  type QueueSort,
} from "./order-queue-view"

// The level a viewer clicked in the order book ladder.
export interface OrderQueueLevel {
  readonly side: LevelSide
  readonly price: number
}

// The level an open Order queue shows, as the ladder marks it: the clicked
// one, or a price the viewer edited, on whichever side the book holds it.
export interface ShownLevel {
  readonly side?: LevelSide
  readonly price: number
}

// Asks for one code's Order queue at one price, the page after `cursor`
// when given: none when the day has none. Fails OrderQueueTimedOut when the
// day's wait for Stockbit ran out. A new loader drops the last one's answers:
// replace it when they stop being true, and only then.
export type OrderQueueLoad = (
  code: StockCode,
  price: number,
  cursor?: OrderQueueCursor
) => Effect.Effect<Option.Option<OrderQueueAnswer>, unknown, HttpClient>

type Shown =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Answered"; readonly answer: OrderQueueAnswer }
  | { readonly _tag: "Failed"; readonly timedOut: boolean }
  | { readonly _tag: "NotRecorded" }

// The Order queue that answers the request on screen, and whether a load is
// running. An answer carries its request and is shown only for that one, so
// another code, price or loader starts from Loading, as does coming back to
// an earlier one. A refresh asks the same request again: its last answer
// stays until the next one lands.
function useOrderQueue(code: StockCode, price: number, load: OrderQueueLoad) {
  const request = useMemo(() => ({ code, price, load }), [code, price, load])
  // How many times the viewer asked again (Refresh, Try again).
  const [asked, setAsked] = useState(0)
  // The last load's answer, by the request and the ask it answered.
  const [answered, setAnswered] = useState<{
    readonly request: typeof request
    readonly asked: number
    readonly shown: Shown
  }>()
  useEffect(() => {
    const settle = (shown: Shown) =>
      Effect.sync(() => setAnswered({ request, asked, shown }))
    // A 401 sends the visitor to sign in; any other failure is shown.
    const fiber = marketRuntime.runFork(
      request.load(request.code, request.price).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            Predicate.isTagged(error, "SignInRequired")
              ? signInAgain
              : settle({
                  _tag: "Failed",
                  timedOut: Predicate.isTagged(error, "OrderQueueTimedOut"),
                }),
          onSuccess: Option.match({
            onNone: () => settle({ _tag: "NotRecorded" }),
            onSome: (answer) => settle({ _tag: "Answered", answer }),
          }),
        })
      )
    )
    return () => {
      marketRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [request, asked])
  const refresh = useCallback(() => setAsked((count) => count + 1), [])
  const current = answered?.request === request ? answered : undefined
  return {
    shown: current?.shown ?? ({ _tag: "Loading" } as const),
    loading: current?.asked !== asked,
    refresh,
  }
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const

// Rows Stockbit sent that didn't read: left out of the table, never shown
// wrong, and said so, so a level whose rows all failed doesn't read as empty.
function Unread({ count }: { count: number }) {
  if (count === 0) return null
  const one = count === 1
  return (
    <p className="text-[12px] text-muted-foreground tabular-nums">
      {Effect.runSync(plain(count))} {one ? "order" : "orders"} from Stockbit
      couldn't be read and {one ? "is" : "are"} left out.
    </p>
  )
}

function QueueTable({
  rows,
  unread,
  sort,
  onSort,
  marketOpen,
  children,
}: {
  rows: ReadonlyArray<QueueRow>
  unread: number
  sort: QueueSort
  onSort: (sort: QueueSort) => void
  marketOpen: boolean
  children?: ReactNode
}) {
  const shown = Effect.runSync(summaryOf(rows))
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
        {Effect.runSync(plain(shown.orders))}{" "}
        {shown.orders === 1 ? "order" : "orders"} shown ·{" "}
        {Effect.runSync(plain(shown.open))} open lots · largest{" "}
        {Effect.runSync(plain(shown.largest))} lots
      </p>
      <Unread count={unread} />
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
                      onClick={() =>
                        onSort(Effect.runSync(nextSort(sort, column.key)))
                      }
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

// The level's orders as the viewer filters and sorts them, and how many rows
// didn't read. Filters and sort run over every order loaded, all pages;
// `end` stays below them, so a view the filters empty, or with no row read
// yet, can still ask for more.
function QueueOrders({
  loaded,
  price,
  filters,
  sort,
  onSort,
  marketOpen,
  end,
}: {
  loaded: OrderQueueOrders
  price: number
  filters: OrderQueueFilters
  sort: QueueSort
  onSort: (sort: QueueSort) => void
  marketOpen: boolean
  end?: ReactNode
}) {
  const rows = Effect.runSync(
    Effect.flatMap(queueRows(loaded), (all) => filterRows(all, filters))
  )
  const unread = loaded.unread ?? 0
  if (rows.length === 0)
    return (
      <>
        <Note>
          {loaded.orders.length > 0 && (
            <p>
              No orders match the filters at {Effect.runSync(plain(price))}.
            </p>
          )}
          <Unread count={unread} />
        </Note>
        {end}
      </>
    )
  return (
    <QueueTable
      rows={Effect.runSync(sortRows(rows, sort))}
      unread={unread}
      sort={sort}
      onSort={onSort}
      marketOpen={marketOpen}
    >
      {end}
    </QueueTable>
  )
}

// An answer with orders: a fetched page with those loaded after it, or a
// recorded snapshot whole. Empty only when Stockbit sent no rows at all.
function AnsweredOrders({
  answer,
  pages,
  ...view
}: Omit<Parameters<typeof QueueOrders>[0], "loaded" | "end" | "marketOpen"> & {
  answer: FetchedOrderQueue | OrderQueueSnapshot
  pages: ReturnType<typeof useOrderQueuePages>
}) {
  const fetched = answer._tag === "Fetched"
  const loaded = fetched ? (pages.loaded ?? answer) : answer
  if (loaded.orders.length === 0 && loaded.unread === undefined)
    return <Note>No orders at {Effect.runSync(plain(view.price))}.</Note>
  return (
    <QueueOrders
      {...view}
      loaded={loaded}
      marketOpen={answer.marketOpen}
      end={
        fetched && (
          <OrderQueueEnd
            phase={pages.phase}
            loadMore={pages.loadMore}
            retry={pages.retry}
          />
        )
      }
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
        <p>
          {shown.timedOut
            ? "The Order queue didn't load: Stockbit didn't answer in time."
            : "The Order queue didn't load: Stockbit refused it, or the relay couldn't fetch it."}
        </p>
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
        {answer.since === undefined ? (
          <>
            <p>Stockbit isn't connected.</p>
            <p>Not seen today.</p>
          </>
        ) : (
          <p>
            Stockbit hasn't been connected since{" "}
            {Effect.runSync(tapeTime(DateTime.toEpochMillis(answer.since)))}.
          </p>
        )}
      </Note>
    )
  return <AnsweredOrders {...view} answer={answer} />
}

// What the viewer chose to see of the clicked level: its price, which they
// may edit (`onPrice` hears each one taken), and the filters. Another level
// starts over from its defaults. Kept in the dialog, not in search params:
// they belong to one level's queue, which the page doesn't keep in its URL
// either (the dialog's open level is open/closed state), and a link can't
// bring back a live Order queue, fetched from Stockbit when it opens.
function useQueueView(
  level: OrderQueueLevel,
  onPrice: ((price: number) => void) | undefined
) {
  const fresh = () => ({
    level,
    price: level.price,
    filters: Effect.runSync(filtersFor(level.side)),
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
    setPrice: (price: number) => {
      change(() => ({ price }))
      onPrice?.(price)
    },
    setFilters: (filters: Partial<OrderQueueFilters>) =>
      change((each) => ({ filters: { ...each.filters, ...filters } })),
    setSort: (sort: QueueSort) => change(() => ({ sort })),
  }
}

// How long before the replay time a recorded snapshot was fetched. Only a
// replay at the close reads one fetched after it.
const ageOf = Effect.fnUntraced(function* (
  fetchedAt: DateTime.Utc,
  replayAt: number
) {
  const ms = replayAt - DateTime.toEpochMillis(fetchedAt)
  if (ms < 0) return "after the close"
  const minutes = Math.floor(ms / 60_000)
  return `${minutes < 1 ? "under 1" : yield* plain(minutes)} min before the replay time`
})

// Where the shown answer came from and when.
const freshnessOf = Effect.fnUntraced(function* (
  shown: Shown,
  replayAt: number | undefined
) {
  if (shown._tag !== "Answered") return undefined
  const { answer } = shown
  if (answer._tag !== "Fetched" && answer._tag !== "Recorded") return undefined
  const fetched = yield* tapeTime(DateTime.toEpochMillis(answer.fetchedAt))
  if (answer._tag === "Fetched") return `Stockbit · fetched ${fetched}`
  if (replayAt === undefined) return undefined
  return `Recorded · fetched ${fetched}, ${yield* ageOf(answer.fetchedAt, replayAt)}`
})

// Whether the shown orders were fetched after the close: they carry broker
// codes.
const closedOf = (shown: Shown) =>
  shown._tag === "Answered" &&
  (shown.answer._tag === "Fetched" || shown.answer._tag === "Recorded") &&
  !shown.answer.marketOpen

// How often the header asks again which side of the book holds an edited
// price.
const SIDE_MS = 1_000

const noSubscribe = () => () => {}
const eachSecond = (listener: () => void) => {
  const timer = setInterval(listener, SIDE_MS)
  return () => clearInterval(timer)
}

// The header's level: its side, as clicked or as the book holds an edited
// price (`sideOf`), toned as its orders are; just the price when it isn't on
// the book. The book moves under an edited price without a new prop, so the
// badge looks again by itself, and draws only when the side changes.
function LevelBadge({
  level,
  price,
  sideOf,
}: {
  level: OrderQueueLevel
  price: number
  sideOf: ((price: number) => LevelSide | undefined) | undefined
}) {
  const edited = price !== level.price
  const read = () => (edited ? sideOf?.(price) : level.side)
  const side = useSyncExternalStore(
    edited ? eachSecond : noSubscribe,
    read,
    read
  )
  const figure = Effect.runSync(plain(price))
  return (
    <span
      data-level
      className={cn(
        "text-[12px] font-semibold tabular-nums",
        side !== undefined && SIDE_TONE[ORDER_SIDE[side]]
      )}
    >
      {side === undefined
        ? figure
        : `${side === "bid" ? "Bid" : "Offer"} ${figure}`}
    </span>
  )
}

/**
 * One level's Order queue: the single orders queued at `level`'s price,
 * first in line on top, as `load` answers them, with their source and fetch
 * time, Refresh and Close. The header names the code and its company
 * (`name`), and the level shown: a price the viewer edits takes its side
 * from `sideOf`, and `onPrice` hears it. Replayed at `replayAt` on a recorded
 * day, it shows the snapshot's age and no Refresh. It fills the frame it is
 * put in: a dialog's body. Memoized: the page around it redraws while the
 * queue stands still, so pass it props that stay the same.
 */
export const OrderQueuePanel = memo(function OrderQueuePanel({
  code,
  name,
  level,
  load,
  onClose,
  sideOf,
  onPrice,
  replayAt,
}: {
  code: StockCode
  name?: string | undefined
  level: OrderQueueLevel
  load: OrderQueueLoad
  onClose: () => void
  sideOf?: ((price: number) => LevelSide | undefined) | undefined
  onPrice?: ((price: number) => void) | undefined
  replayAt?: number | undefined
}) {
  const view = useQueueView(level, onPrice)
  const { shown, loading, refresh } = useOrderQueue(code, view.price, load)
  const fetched =
    shown._tag === "Answered" && shown.answer._tag === "Fetched"
      ? shown.answer
      : undefined
  const pages = useOrderQueuePages(
    fetched,
    useCallback(
      (cursor: OrderQueueCursor) => load(code, view.price, cursor),
      [load, code, view.price]
    )
  )
  const freshness = Effect.runSync(freshnessOf(shown, replayAt))
  const closed = closedOf(shown)
  return (
    <section aria-label="Order queue" className="flex min-w-0 flex-col gap-2">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="text-sm font-semibold">Order queue</h2>
        <span className="text-sm font-bold">{code}</span>
        {name !== undefined && (
          <span className="truncate text-[12px] text-muted-foreground">
            {name}
          </span>
        )}
        <LevelBadge level={level} price={view.price} sideOf={sideOf} />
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
        // A Broker filter holds only while its field shows; kept for the
        // next answer fetched after the close.
        filters={closed ? view.filters : { ...view.filters, broker: "" }}
        sort={view.sort}
        onSort={view.setSort}
        retry={refresh}
        pages={pages}
        replayed={replayAt !== undefined}
      />
    </section>
  )
})
