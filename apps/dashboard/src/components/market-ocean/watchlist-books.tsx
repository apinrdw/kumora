import { IconX } from "@tabler/icons-react"
import type { BookLevel, StockCode, WatchedBook } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { memo, useSyncExternalStore } from "react"

import { Delta } from "@/components/k/delta"
import { KIconButton } from "@/components/k/button"
import { KStatusPill } from "@/components/k/status-pill"
import { ImbalanceBar } from "@/components/market-live/book-readout"
import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import {
  useDayState,
  useDayStateFallback,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import {
  useAuctionIndicative,
  useMergedStale,
} from "@/components/market-live/market-conditions"
import { priceTone } from "@/components/market-live/price-tone"
import { StockCodePicker } from "@/components/market-live/stock-code-picker"
import type { StockCodeList } from "@/components/market-live/use-stock-code-list"
import type { WatchedBooksStore } from "@/components/market-live/watched-books-store"
import { CHANGE_TONE, direction, plain, price } from "@/lib/format"

// The levels a card shows a side, as the watched book carries them.
const LEVELS = 5

const NONE = "—"

const CELL = "h-5 px-1 tabular-nums"

function useWatchedBook(store: WatchedBooksStore, code: StockCode) {
  return useSyncExternalStore(
    store.subscribe,
    () => store.bookOf(code),
    () => undefined
  )
}

function useImbalance(store: BookReadingsStore, code: StockCode) {
  return useSyncExternalStore(
    store.subscribe,
    () => store.readingsOf(code)?.imbalance,
    () => undefined
  )
}

// A figure, or a dash where the book has no level.
const figure = (
  level: BookLevel | undefined,
  read: (level: BookLevel) => number
) => (level === undefined ? Effect.succeed(NONE) : plain(read(level)))

// The best 5 levels a side: Freq, lots and price, bids left and offers
// right, each price coloured against the previous close. No book yet: dashes.
function Levels({ book }: { book: WatchedBook | undefined }) {
  const tone = (level: BookLevel | undefined) =>
    level && Effect.runSync(priceTone(level.price, book?.previousClose))
  return (
    <table className="w-full text-[11px]">
      <thead className="text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
        <tr>
          <th className="text-right font-medium">Freq</th>
          <th className="text-right font-medium">Lot</th>
          <th className="pr-1 text-right font-medium">Bid</th>
          <th className="pl-1 text-left font-medium">Offer</th>
          <th className="text-left font-medium">Lot</th>
          <th className="text-left font-medium">Freq</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: LEVELS }, (_, index) => {
          const bid = book?.bids[index]
          const offer = book?.offers[index]
          return (
            <tr key={index}>
              <td className={cn(CELL, "text-right text-muted-foreground")}>
                {Effect.runSync(figure(bid, (level) => level.orders))}
              </td>
              <td className={cn(CELL, "text-right")}>
                {Effect.runSync(figure(bid, (level) => level.lots))}
              </td>
              <td className={cn(CELL, "text-right font-semibold", tone(bid))}>
                {Effect.runSync(figure(bid, (level) => level.price))}
              </td>
              <td className={cn(CELL, "font-semibold", tone(offer))}>
                {Effect.runSync(figure(offer, (level) => level.price))}
              </td>
              <td className={CELL}>
                {Effect.runSync(figure(offer, (level) => level.lots))}
              </td>
              <td className={cn(CELL, "text-muted-foreground")}>
                {Effect.runSync(figure(offer, (level) => level.orders))}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// The card's top line: the last price (or, in an auction, where the code
// would match) and the day's change.
function LastPrice({
  code,
  dayStates,
}: {
  code: StockCode
  dayStates: DayStateStore
}) {
  const state = useDayState(dayStates, code)
  const indicative = useAuctionIndicative(code)
  const change = state?.change
  const tone =
    change === undefined
      ? ""
      : CHANGE_TONE[Effect.runSync(direction(change.amount))]
  if (indicative !== undefined)
    return (
      <span className="tabular-nums">
        <span className="mr-1 text-[10px] text-muted-foreground">
          Indicative
        </span>
        {Effect.runSync(price(indicative.price))}
      </span>
    )
  if (state === undefined)
    return <span className="text-muted-foreground">{NONE}</span>
  return (
    <span className={cn("flex items-baseline gap-1 tabular-nums", tone)}>
      <b aria-label="Last price">{Effect.runSync(price(state.last))}</b>
      <Delta value={change?.percent} className="text-[11px]" />
    </span>
  )
}

interface CardProps {
  readonly code: StockCode
  readonly name: string | undefined
  readonly dayStates: DayStateStore
  readonly readings: BookReadingsStore
  readonly books: WatchedBooksStore
  readonly onSelect: (code: StockCode) => void
  readonly onRemove: (code: StockCode) => void
}

// One watched code's order book card, memoized: it re-renders when its own
// figures change. A click anywhere on it but its × selects its code.
const BookCard = memo(function BookCard({
  code,
  name,
  dayStates,
  readings,
  books,
  onSelect,
  onRemove,
}: CardProps) {
  const book = useWatchedBook(books, code)
  const imbalance = useImbalance(readings, code)
  return (
    <article
      data-code={code}
      aria-label={`${code} order book`}
      className="bg-surface hover:bg-elevated relative flex flex-col gap-1.5 rounded-md border border-border p-2"
    >
      <header className="flex min-w-0 items-center gap-2 text-[12px]">
        {/* Stretched over the card, so a click anywhere on it selects. */}
        <button
          type="button"
          className="font-semibold after:absolute after:inset-0 after:content-[''] hover:underline"
          onClick={() => onSelect(code)}
        >
          {code}
        </button>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          {name}
        </span>
        <LastPrice code={code} dayStates={dayStates} />
        <KIconButton
          icon={IconX}
          label={`Remove ${code}`}
          size="sm"
          tooltip={false}
          className="relative z-10"
          onClick={() => onRemove(code)}
        />
      </header>
      <div className="grid grid-cols-[1fr] items-center">
        <ImbalanceBar imbalance={imbalance} />
      </div>
      <Levels book={book} />
    </article>
  )
})

/**
 * Market Ocean's watchlist books (spec apinrdw/kumora#908, "Watchlist books
 * pane"): each watchlist code as a small order book card, live from the
 * viewer socket, in as many columns as the pane fits. The header's picker
 * adds a code; a card's × removes it; a click on a card selects it. The
 * watchlist is the browser's own, shared with Live Waves.
 */
export function WatchlistBooks({
  codes,
  list,
  dayStates,
  readings,
  books,
  onAdd,
  onRemove,
  onSelect,
}: {
  codes: ReadonlyArray<StockCode>
  list: StockCodeList
  dayStates: DayStateStore
  readings: BookReadingsStore
  books: WatchedBooksStore
  onAdd: (code: StockCode) => void
  onRemove: (code: StockCode) => void
  onSelect: (code: StockCode) => void
}) {
  const fallback = useDayStateFallback(dayStates)
  // Both feeds down: the last figures stay, dimmed.
  const stale = useMergedStale()
  const names =
    list._tag === "Ready"
      ? new Map(list.codes.map((listed) => [listed.code, listed.name]))
      : undefined
  return (
    <section
      aria-label="Watchlist"
      data-stale={stale || undefined}
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          Watchlist
          {stale && <KStatusPill status="stale" />}
        </h2>
        {fallback && (
          <span
            className="text-warning ring-warning/40 rounded-xs px-1 text-[11px] ring-1"
            title="Stockbit's live prices are lost: figures from Ajaib and the merged tape."
          >
            Ajaib
          </span>
        )}
        <StockCodePicker
          list={list}
          label="Add code…"
          placeholder="Add code…"
          onPick={onAdd}
          className="ml-auto w-full max-w-[180px]"
        />
      </header>
      {codes.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-muted-foreground">
          No codes yet. Add one above.
        </p>
      ) : (
        <div
          className={cn(
            "grid min-h-0 grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] content-start gap-2 overflow-y-auto",
            stale && "opacity-50"
          )}
        >
          {codes.map((code) => (
            <BookCard
              key={code}
              code={code}
              name={names?.get(code)}
              dayStates={dayStates}
              readings={readings}
              books={books}
              onSelect={onSelect}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
    </section>
  )
}
