import { useRouter } from "@tanstack/react-router"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { Effect } from "effect"
import {
  clientRuntime,
  fetchOrderQueue,
  type Answered,
  type StockCode,
} from "@workspace/client"
import {
  INDEX_CODES,
  type BookEvent,
  type RelayGap,
  type ViewerDown,
  type WibDate,
} from "@workspace/relay"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"

import { useBookAlerts } from "@/components/book-alerts/use-book-alerts"
import { KButton } from "@/components/k/button"
import {
  OrderQueuePanel,
  type OrderQueueLevel,
  type OrderQueueLoad,
  type ShownLevel,
} from "@/components/order-queue/order-queue-panel"
import type { LevelSide } from "@/components/order-queue/order-queue-view"
import { RecordedOrderQueue } from "@/components/order-queue/recorded-order-queue"
import type { ClosedMarket } from "@/server/market-live/closed-market"

import { useAllCodes } from "./all-codes"
import type { BookEventStore } from "./book-event-store"
import {
  BookEventList,
  useBookEvents,
  useRecentBookEvents,
} from "./book-events"
import { makeBookReadingsStore } from "./book-readings-store"
import { BookReadout } from "./book-readout"
import { makeCandleStore } from "./candle-store"
import { landOnPicked, makeChartPair } from "./chart-pair"
import {
  makeBookFiguresStore,
  type BookFiguresStore,
} from "./book-figures-store"
import { makeDayStateStore, type DayStateStore } from "./day-state-store"
import type { HeatmapStore } from "./heatmap-store"
import { LiveChart } from "./live-chart"
import { MarketConditionsBar, useRelayGaps } from "./market-conditions"
import { OrderBookPanel } from "./order-book-panel"
import { makeOrderBookStore, type OrderBookStore } from "./order-book-store"
import {
  RecordedConditionsBar,
  RecordedOrderBook,
  useRecordedDay,
  useReplayCursor,
} from "./recorded-day"
import type { ReplayCursor } from "./replay-cursor"
import { StockCodePicker } from "./stock-code-picker"
import { useSweepAlertPlayer } from "./sweep-alert-player"
import { useSweeps } from "./sweep-log"
import type { SweepStore } from "./sweep-store"
import { TransportBar } from "./transport-bar"
import { useHeatmap } from "./use-heatmap"
import { useRememberedTopN } from "./use-chart-settings"
import { useStockCodeList, type StockCodeList } from "./use-stock-code-list"
import { useWatchlist } from "./use-watchlist"
import { makeWatchedBooksStore } from "./watched-books-store"
import { useWatchlistSweeps } from "./watchlist-sweeps"

// The selected code in depth for one day shown, as Market Live Waves and
// Market Ocean both show it: its stores, the page's one viewer socket's
// message dispatch, and the panels over them. Each page lays the panels out
// its own way.

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
//
// Asked again when the loader's answer may change: 08:40, the 17:00 seal,
// midnight. Given the load itself, whose answer is a new object each time,
// each load arms the next ask, even one naming the same delay as the load
// before; a bare delay arms one only when it changes.
export function useLoaderRefresh(
  loaded: number | { readonly refreshIn: number }
) {
  const router = useRouter()
  useEffect(() => {
    const changesIn = typeof loaded === "number" ? loaded : loaded.refreshIn
    const timer = setTimeout(() => void router.invalidate(), changesIn + 1000)
    return () => clearTimeout(timer)
  }, [router, loaded])
}

// What Market Ocean's market panes show (spec apinrdw/kumora#908, "One
// viewer socket"): the live day, fed by the page's one socket; today's
// close, the market shut on the live date, fed by a
// listening socket of their own; or a past day, which they don't show.
// Decision: Market Ocean opens one viewer socket
// (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
export type MarketDay = "live" | "close" | "past"

/**
 * The day a page shows: the URL's recorded `day`; else, while the market is
 * shut, the latest trading day at its close; else none, the live day. The
 * closed market's answer holds for the live page only. `market` is the
 * market panes' day: today's close only with no `day` in the URL and the
 * closed day being `today`, the market clock's date. `mount` names what fills
 * the page's stores, the market panes' socket included: it changes whenever
 * `shown` or `market` does, so a page keyed by it drops every store and
 * socket with the day mode that filled them (today's close picked as a
 * recorded day keeps the date and changes the mount).
 */
export const shownDay = (
  day: WibDate | undefined,
  closed: ClosedMarket["closed"],
  today: WibDate
) =>
  Effect.sync(
    (): {
      readonly shown: WibDate | undefined
      readonly closed: ClosedMarket["closed"]
      readonly market: MarketDay
      readonly mount: string
    } => {
      const of = (
        shown: WibDate | undefined,
        closedNow: ClosedMarket["closed"],
        market: MarketDay
      ) => ({
        shown,
        closed: closedNow,
        market,
        mount: `${market} ${shown ?? ""}`,
      })
      if (day !== undefined) return of(day, undefined, "past")
      if (closed === undefined) return of(undefined, closed, "live")
      return of(closed.day, closed, closed.day === today ? "close" : "past")
    }
  )

interface CodeSearch {
  readonly code?: StockCode | undefined
  readonly event?: string | undefined
}

/**
 * Changes to a page's search params through its `navigate`. `select` picks a
 * code: it adds a history entry and leaves the event. `change(patch, true)`
 * switches a view: it replaces the entry and keeps the scroll.
 */
export function useSearchChange<S extends CodeSearch>(
  navigate: (options: {
    search: (previous: S) => S
    replace: boolean
    resetScroll: boolean
  }) => Promise<void>
) {
  const change = useCallback(
    (patch: Partial<S>, view: boolean) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: view,
        resetScroll: !view,
      }),
    [navigate]
  )
  const select = useCallback(
    (code: StockCode) =>
      change({ code, event: undefined } as Partial<S>, false),
    [change]
  )
  return { change, select }
}

// One store per selected code; the Select for it brings a fresh snapshot.
function useCodeStores(
  selected: StockCode,
  day: WibDate | undefined,
  today: WibDate
) {
  const candles = useMemo(
    () => Effect.runSync(makeCandleStore(selected)),
    [selected]
  )
  const book = useMemo(
    () => Effect.runSync(makeOrderBookStore(selected)),
    [selected]
  )
  const heatmap = useHeatmap(selected, day, today)
  const sweeps = useSweeps(selected, day, today)
  const bookEvents = useBookEvents(selected, day)
  useRememberedTopN(sweeps)
  return { candles, book, heatmap, sweeps, bookEvents }
}

// The candle chart and the footprint chart, moving together; each code's
// charts attach afresh. A sweep picked in the log or on the candle chart moves
// the footprint chart to its minute, and an event picked in the Book
// readout's list or by a link lands both charts on its minute.
function useChartPair(sweeps: SweepStore, bookEvents: BookEventStore) {
  const [pair] = useState(() => Effect.runSync(makeChartPair()))
  useEffect(
    () =>
      sweeps.subscribe((change) => {
        if (change._tag === "Selected") pair.jumpTo(change.minute)
      }),
    [sweeps, pair]
  )
  useEffect(() => landOnPicked(bookEvents, pair), [bookEvents, pair])
  return pair
}

const NO_CODES: ReadonlyArray<StockCode> = []

/**
 * Everything the page shows of `selected` on `day` (none: the live day), and
 * `apply`, which hands each viewer message to every store. `alsoWatch` is
 * watched beside the viewer's watchlist: its codes' Day states come down the
 * socket, or from the recorded day, though no watchlist row shows them.
 */
export function useSelectedCodeDay({
  day,
  today,
  selected,
  select,
  alsoWatch = NO_CODES,
  page,
}: {
  day: WibDate | undefined
  // The market clock's date: the live page's day.
  today: WibDate
  selected: StockCode
  select: (code: StockCode) => void
  alsoWatch?: ReadonlyArray<StockCode>
  // The page's name, for its reload alert.
  page?: string
}) {
  const codes = useStockCodeList(day, today)
  const { candles, book, heatmap, sweeps, bookEvents } = useCodeStores(
    selected,
    day,
    today
  )
  // An index has no aggressor sides: plain candles and total volume only.
  const flow = INDEX_CODES.includes(selected)
    ? undefined
    : { heatmap, sweeps, bookEvents }
  const pair = useChartPair(sweeps, bookEvents)
  // The watchlist's Day state store starts empty on the server, and
  // the loader gives it no server snapshot. The watchlist's codes live in the
  // browser's localStorage (use-watchlist.ts), so the server can't know which
  // codes' Day states to load. The server render shows no codes, and the
  // rows fill once the page hydrates and the viewer socket's snapshot arrives.
  // Every code's book readings: a snapshot carries them all, whichever code
  // it selected, so one store serves every code picked. The live page's
  // standout sweeps, every code's, likewise (`useAllCodes`). The watched
  // codes' best levels, which Market Ocean's watchlist books read (spec
  // apinrdw/kumora#908); Live Waves' watchlist shows none. The selected and
  // watched codes' book figures, which both books read (spec
  // apinrdw/kumora#974).
  const [{ dayStates, bookFigures, readings, watchedBooks }] = useState(() => ({
    dayStates: clientRuntime.runSync(makeDayStateStore()),
    bookFigures: clientRuntime.runSync(makeBookFiguresStore()),
    readings: Effect.runSync(makeBookReadingsStore),
    watchedBooks: Effect.runSync(makeWatchedBooksStore),
  }))
  const { store: standouts, tab: allCodes } = useAllCodes({
    day,
    index: flow === undefined,
    onSelect: select,
  })
  const watchlist = useWatchlist()
  const watched = useMemo(
    () =>
      alsoWatch.length === 0
        ? watchlist.codes
        : [...new Set([...watchlist.codes, ...alsoWatch])],
    [watchlist.codes, alsoWatch]
  )
  const cursor = useReplayCursor(day)
  const { store: watchlistSweepsStore, tab: watchlistSweeps } =
    useWatchlistSweeps({
      day,
      today,
      cursor,
      codes: watchlist.codes,
      standouts,
      onSelect: select,
    })
  const gaps = useRecordedDay({
    day,
    cursor,
    selected,
    watchlist: watched,
    candles,
    book,
    dayStates,
    bookFigures,
  })
  const player = useSweepAlertPlayer(day)
  // A recorded day never alerts.
  const tellAlerts = useBookAlerts(cursor === undefined)
  // The viewer socket feeds the whole page, so its reload alert sits above
  // the panels.
  const newVersion = useNewVersion(page)
  // What the page's one viewer socket feeds on the live day: every store,
  // then the browser's book event alerts. `answered`: what a snapshot
  // answers (use-viewer-socket.ts).
  // Decision: Market Ocean opens one viewer socket
  // (apps/dashboard/docs/adr/0171-market-ocean-opens-one-viewer-socket.md)
  const apply = useCallback(
    (message: ViewerDown, answered: Answered | undefined) => {
      candles.apply(message)
      sweeps.apply(message)
      book.apply(message)
      heatmap.apply(message)
      dayStates.apply(message)
      bookFigures.apply(message)
      readings.apply(message)
      watchedBooks.apply(message)
      bookEvents.apply(message)
      standouts.apply(message)
      watchlistSweepsStore.apply(message, answered)
      clientRuntime.runFork(player.hear(message))
      tellAlerts(message)
    },
    [
      candles,
      sweeps,
      book,
      heatmap,
      dayStates,
      bookFigures,
      readings,
      watchedBooks,
      bookEvents,
      standouts,
      watchlistSweepsStore,
      player,
      tellAlerts,
    ]
  )
  return {
    day,
    today,
    selected,
    select,
    codes,
    stores: {
      candles,
      book,
      heatmap,
      dayStates,
      bookFigures,
      readings,
      watchedBooks,
      bookEvents,
    },
    flow,
    pair,
    allCodes,
    watchlistSweeps,
    watchlist,
    watched,
    cursor,
    gaps,
    // A recorded day's sweeps can have broker codes: its log gains the
    // broker columns and the width for them.
    withBrokers: day !== undefined,
    newVersion,
    apply,
  }
}

export type SelectedCodeDay = ReturnType<typeof useSelectedCodeDay>

// The feed pills and market phase: live, or the recorded day's at the cursor.
function ConditionsBar({
  cursor,
  closed,
}: {
  cursor: ReplayCursor | undefined
  closed: ClosedMarket["closed"]
}) {
  return cursor === undefined ? (
    <MarketConditionsBar />
  ) : (
    <RecordedConditionsBar cursor={cursor} closed={closed} />
  )
}

// The gaps shown: the recorded day's, or the relay's on the live day.
function useShownGaps(view: SelectedCodeDay) {
  const liveGaps = useRelayGaps()
  return view.cursor === undefined ? liveGaps : view.gaps
}

/**
 * The selected code's chart column: the candle chart and the footprint
 * chart, the search that picks a code in its header, and the transport bar on
 * a recorded day.
 */
export function SelectedCodeChart({
  view,
  closed,
}: {
  view: SelectedCodeDay
  closed: ClosedMarket["closed"]
}) {
  const gaps = useShownGaps(view)
  const { stores, flow, cursor } = view
  return (
    <LiveChart
      store={stores.candles}
      {...flow}
      pair={view.pair}
      gaps={gaps}
      dayStates={stores.dayStates}
      conditions={<ConditionsBar cursor={cursor} closed={closed} />}
      cursor={cursor}
      transport={cursor && <TransportBar cursor={cursor} gaps={view.gaps} />}
      search={
        <StockCodePicker
          list={view.codes}
          label="Search stock code"
          shortcut="Ctrl K"
          onPick={view.select}
          className="ml-auto w-full max-w-xs"
        />
      }
    />
  )
}

// The selected code's book readout and, in it, its book events; `event` is
// the one a link lands on.
export function SelectedCodeReadout({
  view,
  event,
}: {
  view: SelectedCodeDay
  event: string | undefined
}) {
  const gaps = useShownGaps(view)
  const { stores, cursor } = view
  return (
    <BookReadout
      code={view.selected}
      today={view.today}
      readings={stores.readings}
      book={stores.book}
      dayStates={stores.dayStates}
      cursor={cursor}
      gaps={gaps}
      events={
        <BookEventList
          store={stores.bookEvents}
          cursor={cursor}
          landOn={event}
        />
      }
    />
  )
}

// The selected code's order book, its levels marked with their recent book
// events: live, or as of the cursor.
export function SelectedCodeBook({ view }: { view: SelectedCodeDay }) {
  const { stores, cursor } = view
  return (
    <BookPanel
      store={stores.book}
      dayStates={stores.dayStates}
      bookFigures={stores.bookFigures}
      heatmap={stores.heatmap}
      events={stores.bookEvents}
      cursor={cursor}
      gaps={view.gaps}
      today={view.today}
      name={Effect.runSync(companyOf(view.codes, view.selected))}
    />
  )
}

// The side of `store`'s book holding `price` now, if either does.
const bookSideAt = (store: OrderBookStore, price: number) =>
  Effect.sync((): LevelSide | undefined => {
    const book = store.book()
    if (book?._tag !== "OrderBook") return undefined
    if (book.bids.some((level) => level.price === price)) return "bid"
    if (book.offers.some((level) => level.price === price)) return "offer"
    return undefined
  })

// The company `codes` lists for `code`, once the list has loaded.
const companyOf = (codes: StockCodeList, code: StockCode) =>
  Effect.sync(() =>
    codes._tag === "Ready"
      ? codes.codes.find((listed) => listed.code === code)?.name
      : undefined
  )

// The level whose Order queue is open, in a modal dialog over the page, as
// the book column is too narrow for its ten columns (spec
// apinrdw/kumora#988). `open` takes the level and the ladder cell clicked;
// closing returns focus to that cell. The level stays through the dialog's
// closing so its content and focus stay until it is gone. A price edited in
// the queue moves the ladder's mark to it (`onPrice`), on the side the book
// holds it, or nowhere off the book.
function useOrderQueueDialog(store: OrderBookStore) {
  const [queue, setQueue] = useState<{
    readonly level: OrderQueueLevel
    readonly price: number
    readonly open: boolean
  }>()
  const from = useRef<HTMLElement>(null)
  const open = useCallback((level: OrderQueueLevel, cell: HTMLElement) => {
    from.current = cell
    setQueue({ level, price: level.price, open: true })
  }, [])
  const close = useCallback(
    () => setQueue((shown) => shown && { ...shown, open: false }),
    []
  )
  const onPrice = useCallback(
    (price: number) => setQueue((shown) => shown && { ...shown, price }),
    []
  )
  const sideOf = useCallback(
    (price: number) => Effect.runSync(bookSideAt(store, price)),
    [store]
  )
  const picked: ShownLevel | undefined =
    queue?.open !== true
      ? undefined
      : queue.price === queue.level.price
        ? queue.level
        : { price: queue.price }
  return {
    level: queue?.level,
    // The level shown only while open, as the ladder marks it.
    picked,
    from,
    open,
    close,
    onPrice,
    sideOf,
  }
}

// The dialog `useOrderQueueDialog` opens, showing `children` for its level.
function OrderQueueDialog({
  queue,
  children,
}: {
  queue: ReturnType<typeof useOrderQueueDialog>
  children: (level: OrderQueueLevel) => ReactNode
}) {
  return (
    <Dialog
      open={queue.picked !== undefined}
      onOpenChange={(next) => {
        if (!next) queue.close()
      }}
    >
      <DialogBackdrop />
      <DialogContent
        finalFocus={() => queue.from.current}
        className="max-h-[min(760px,calc(100dvh-3rem))] w-[min(1080px,calc(100%-2rem))] bg-popover p-4 text-popover-foreground"
      >
        <DialogTitle className="sr-only">Order queue</DialogTitle>
        {queue.level !== undefined && children(queue.level)}
      </DialogContent>
    </Dialog>
  )
}

// The live book, and the Order queue of the level clicked in its ladder in
// the dialog. Keyed by code, so a new code starts closed.
function LiveBook({
  store,
  dayStates,
  bookFigures,
  marks,
  today,
  name,
}: {
  store: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  marks: ReadonlyArray<BookEvent> | undefined
  today: WibDate
  name: string | undefined
}) {
  const queue = useOrderQueueDialog(store)
  const load = useCallback<OrderQueueLoad>(
    (code, price, cursor) =>
      fetchOrderQueue(today, {
        code,
        price,
        ...(cursor === undefined ? {} : { cursor }),
      }),
    [today]
  )
  return (
    <>
      <OrderBookPanel
        store={store}
        dayStates={dayStates}
        bookFigures={bookFigures}
        marks={marks}
        onLevel={queue.open}
        picked={queue.picked}
      />
      <OrderQueueDialog queue={queue}>
        {(level) => (
          <OrderQueuePanel
            code={store.code}
            name={name}
            level={level}
            load={load}
            onClose={queue.close}
            sideOf={queue.sideOf}
            onPrice={queue.onPrice}
          />
        )}
      </OrderQueueDialog>
    </>
  )
}

function BookPanel({
  store,
  dayStates,
  bookFigures,
  heatmap,
  events,
  cursor,
  gaps,
  today,
  name,
}: {
  store: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  heatmap: HeatmapStore
  events: BookEventStore
  cursor: ReplayCursor | undefined
  gaps: ReadonlyArray<RelayGap>
  today: WibDate
  name: string | undefined
}) {
  const marks = useRecentBookEvents(events, cursor)
  return cursor === undefined ? (
    <LiveBook
      key={store.code}
      store={store}
      dayStates={dayStates}
      bookFigures={bookFigures}
      marks={marks}
      today={today}
      name={name}
    />
  ) : (
    <RecordedBook
      key={store.code}
      name={name}
      store={store}
      dayStates={dayStates}
      bookFigures={bookFigures}
      heatmap={heatmap}
      cursor={cursor}
      gaps={gaps}
      marks={marks}
    />
  )
}

// The recorded book, and the recorded Order queue of the level clicked in
// its ladder in the same dialog as live. Keyed by code, as the live one is.
function RecordedBook({
  name,
  ...props
}: {
  store: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  heatmap: HeatmapStore
  cursor: ReplayCursor
  gaps: ReadonlyArray<RelayGap>
  marks: ReadonlyArray<BookEvent> | undefined
  name: string | undefined
}) {
  const queue = useOrderQueueDialog(props.store)
  return (
    <>
      <RecordedOrderBook
        {...props}
        onLevel={queue.open}
        picked={queue.picked}
      />
      <OrderQueueDialog queue={queue}>
        {(level) => (
          <RecordedOrderQueue
            code={props.store.code}
            name={name}
            level={level}
            cursor={props.cursor}
            onClose={queue.close}
            sideOf={queue.sideOf}
            onPrice={queue.onPrice}
          />
        )}
      </OrderQueueDialog>
    </>
  )
}

// The reload alert for the page named `page`, shown once `outdated` is
// called: the viewer socket closed with 4426 and the page stops updating
// until reloaded.
function useNewVersion(page = "Market Ocean") {
  const [newVersion, setNewVersion] = useState(false)
  const outdated = useCallback(() => setNewVersion(true), [])
  const alert = newVersion && (
    <div role="alert" className="flex items-center gap-3 text-[13px]">
      <span>A new version of {page} is out. Reload to continue.</span>
      <KButton size="sm" onClick={() => window.location.reload()}>
        Reload
      </KButton>
    </div>
  )
  return { alert, outdated }
}
