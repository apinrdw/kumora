import { IconFilter, IconPin, IconPinFilled, IconX } from "@tabler/icons-react"
import { Input, InputClear, InputGroup } from "@ui-sdk/react/input"
import type { BookLevel, StockCode, WatchedBook } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
} from "react"

import { Delta } from "@/components/k/delta"
import { KButton, KIconButton } from "@/components/k/button"
import { FIELD_HEIGHT, fieldControl } from "@/components/k/input"
import { ImbalanceBar } from "@/components/market-live/book-readout"
import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import type { BookFiguresStore } from "@/components/market-live/book-figures-store"
import { LabelledBar, BookMeters } from "@/components/market-live/book-meters"
import { DayFigures } from "@/components/market-live/day-figures"
import {
  useDayState,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import { useAuctionIndicative } from "@/components/market-live/market-conditions"
import { priceTone } from "@/components/market-live/price-tone"
import type { StockCodeList } from "@/components/market-live/use-stock-code-list"
import type { WatchedBooksStore } from "@/components/market-live/watched-books-store"
import { WatchlistFrame } from "@/components/market-live/watchlist"
import {
  CHANGE_TONE,
  NONE,
  direction,
  directionTone,
  plain,
  price,
  signed,
} from "@/lib/format"

// The levels a side a watched book carries and shows.
const LEVELS = 5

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

// A level's lots per order, in whole lots; a dash without orders.
const perOrder = (level: BookLevel | undefined) =>
  level !== undefined && level.orders > 0
    ? plain(Math.round(level.lots / level.orders))
    : Effect.succeed(NONE)

const LOTS_PER_ORDER = (
  <abbr title="Lots per order" className="no-underline">
    Lot/Ord
  </abbr>
)

// The best 5 levels a side: lots per order, Freq, lots and price, bids left and offers
// right, each price coloured against the previous close. No book yet: dashes.
function Levels({ book }: { book: WatchedBook | undefined }) {
  const tone = (level: BookLevel | undefined) =>
    level && Effect.runSync(priceTone(level.price, book?.previousClose))
  return (
    <table className="w-full text-[11px]">
      <thead className="text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
        <tr>
          <th className="text-right font-medium">{LOTS_PER_ORDER}</th>
          <th className="text-right font-medium">Freq</th>
          <th className="text-right font-medium">Lot</th>
          <th className="pr-1 text-right font-medium">Bid</th>
          <th className="pl-1 text-left font-medium">Offer</th>
          <th className="text-left font-medium">Lot</th>
          <th className="text-left font-medium">Freq</th>
          <th className="text-left font-medium">{LOTS_PER_ORDER}</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: LEVELS }, (_, index) => {
          const bid = book?.bids[index]
          const offer = book?.offers[index]
          return (
            <tr key={index}>
              <td className={cn(CELL, "text-right text-muted-foreground")}>
                {Effect.runSync(perOrder(bid))}
              </td>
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
              <td className={cn(CELL, "text-muted-foreground")}>
                {Effect.runSync(perOrder(offer))}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// The watched book's top line: the last price (or, in an auction, where the code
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

// The book's imbalance under its label and signed percent, apart from the
// day meters above it.
function Imbalance({ imbalance }: { imbalance: number | undefined }) {
  const percent = imbalance === undefined ? undefined : imbalance * 100
  return (
    <LabelledBar
      label="Imbalance"
      value={
        // Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
        // (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
        percent === undefined
          ? undefined
          : `${Effect.runSync(signed(percent, 0))}%`
      }
      tone={
        percent === undefined
          ? undefined
          : Effect.runSync(directionTone(Math.round(percent)))
      }
    >
      <ImbalanceBar imbalance={imbalance} />
    </LabelledBar>
  )
}

interface WatchedBookViewProps {
  readonly code: StockCode
  readonly name: string | undefined
  readonly pinned: boolean
  // A recorded day: the book's day figures stay live only.
  readonly recorded: boolean
  readonly dayStates: DayStateStore
  readonly bookFigures: BookFiguresStore
  readonly readings: BookReadingsStore
  readonly books: WatchedBooksStore
  readonly onSelect: (code: StockCode) => void
  readonly onRemove: (code: StockCode) => void
  readonly onTogglePin: (code: StockCode) => void
}

// One watched code's watched book, memoized: it re-renders when its own
// figures change. A click anywhere on it but its pin and × selects its code.
// Pinned, its pin is filled and its border Teal.
const WatchedBookView = memo(function WatchedBookView({
  code,
  name,
  pinned,
  recorded,
  dayStates,
  bookFigures,
  readings,
  books,
  onSelect,
  onRemove,
  onTogglePin,
}: WatchedBookViewProps) {
  const book = useWatchedBook(books, code)
  const imbalance = useImbalance(readings, code)
  return (
    <article
      data-code={code}
      aria-label={`${code} order book`}
      className={cn(
        "bg-surface hover:bg-elevated relative flex flex-col gap-1.5 rounded-md border border-border p-2",
        pinned && "border-primary/55"
      )}
    >
      <header className="flex min-w-0 items-center gap-2 text-[12px]">
        {/* Stretched over the watched book, so a click anywhere on it selects. */}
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
          icon={pinned ? IconPinFilled : IconPin}
          label={`Pin ${code}`}
          aria-pressed={pinned}
          size="sm"
          tooltip={false}
          className={cn(
            "relative z-10",
            pinned && "hover:text-accent-hover text-primary"
          )}
          onClick={() => onTogglePin(code)}
        />
        <KIconButton
          icon={IconX}
          label={`Remove ${code}`}
          size="sm"
          tooltip={false}
          className="relative z-10"
          onClick={() => onRemove(code)}
        />
      </header>
      <DayFigures
        dayStates={dayStates}
        bookFigures={bookFigures}
        code={code}
        none={recorded}
      />
      <BookMeters store={bookFigures} code={code} none={recorded} />
      <Imbalance imbalance={imbalance} />
      <Levels book={book} />
    </article>
  )
})

// Where each watched book in `grid` stands, by code, read against the grid,
// so its scroll moves none.
const placesIn = (grid: HTMLElement | null) =>
  new Map(
    [...(grid?.querySelectorAll<HTMLElement>("[data-code]") ?? [])].map(
      (book) => [
        book.dataset["code"],
        { x: book.offsetLeft, y: book.offsetTop },
      ]
    )
  )

// Slides each watched book that `order` moved from where it stood to its new
// place, so the eye follows a pinned book to the front. A resized pane only
// re-reads the places. Off under reduced motion.
function useReorderMotion(order: ReadonlyArray<StockCode>) {
  const grid = useRef<HTMLDivElement>(null)
  const places = useRef(placesIn(null))
  useLayoutEffect(() => {
    const now = placesIn(grid.current)
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    for (const code of order) {
      const book = grid.current?.querySelector<HTMLElement>(
        `[data-code="${code}"]`
      )
      const was = places.current.get(code)
      if (book === null || book === undefined) continue
      const dx = was === undefined ? 0 : was.x - book.offsetLeft
      const dy = was === undefined ? 0 : was.y - book.offsetTop
      if (!still && (dx !== 0 || dy !== 0))
        book.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
        )
    }
    places.current = now
  }, [order])
  useEffect(() => {
    const node = grid.current
    if (node === null) return
    const resized = new ResizeObserver(() => {
      places.current = placesIn(node)
    })
    resized.observe(node)
    return () => resized.disconnect()
  }, [])
  return grid
}

// The Watchlist filter's field: a search input with a clear button. Esc
// clears it and goes no further; Enter calls `onEnter`.
function WatchlistFilter({
  field,
  text,
  onText,
  onEnter,
}: {
  field: Ref<HTMLInputElement>
  text: string
  onText: (text: string) => void
  onEnter: () => void
}) {
  return (
    <InputGroup className="relative flex w-[180px] min-w-0 items-center">
      <IconFilter
        aria-hidden
        stroke={1.75}
        className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground"
      />
      <Input
        ref={field}
        type="search"
        aria-label="Filter watchlist"
        placeholder="Filter watchlist"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onValueChange={onText}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            onText("")
          } else if (event.key === "Enter") {
            event.preventDefault()
            onEnter()
          }
        }}
        className={cn(
          fieldControl,
          FIELD_HEIGHT.sm,
          "pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
        )}
      />
      <InputClear
        aria-label="Clear filter"
        className="absolute right-1.5 grid size-6 place-items-center rounded-xs text-muted-foreground hover:text-foreground"
      >
        <IconX aria-hidden className="size-3.5" />
      </InputClear>
    </InputGroup>
  )
}

/**
 * Market Ocean's watchlist books (spec apinrdw/kumora#908, "Watchlist books
 * pane"): each watchlist code as a small order book, its watched book, live from the
 * viewer socket, in as many columns as the pane fits. The header's picker
 * adds a code; a watched book's × removes it; a click on a watched book selects it. The
 * watchlist is the browser's own, shared with Live Waves. A watched book's pin
 * keeps its code at the front: pinned codes first, then the rest, each in
 * code order; a book that moves for it slides to its new place. The Watchlist
 * filter (spec apinrdw/kumora#1019) shows only the codes whose stock code or
 * company name holds its text, in that order; its text is this pane's own
 * state, which a resize keeps since the pane is re-homed, not remounted.
 */
export function WatchlistBooks({
  codes,
  pinned,
  list,
  recorded,
  dayStates,
  bookFigures,
  readings,
  books,
  onAdd,
  onRemove,
  onTogglePin,
  onSelect,
}: {
  codes: ReadonlyArray<StockCode>
  pinned: ReadonlyArray<StockCode>
  list: StockCodeList
  // A recorded day, whose watched books show no day figures.
  recorded: boolean
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  readings: BookReadingsStore
  books: WatchedBooksStore
  onAdd: (code: StockCode) => void
  onRemove: (code: StockCode) => void
  onTogglePin: (code: StockCode) => void
  onSelect: (code: StockCode) => void
}) {
  // Pinned codes first, then the rest, each A to Z, whatever order the codes
  // were added or pinned in.
  const sorted = useMemo(() => {
    const inCodeOrder = [...codes].sort()
    return [
      ...inCodeOrder.filter((code) => pinned.includes(code)),
      ...inCodeOrder.filter((code) => !pinned.includes(code)),
    ]
  }, [codes, pinned])
  const names = useMemo(
    () =>
      list._tag === "Ready"
        ? new Map(list.codes.map((listed) => [listed.code, listed.name]))
        : undefined,
    [list]
  )
  const [text, setText] = useState("")
  const field = useRef<HTMLInputElement>(null)
  const query = text.trim().toLowerCase()
  const shown = useMemo(
    () =>
      query === ""
        ? sorted
        : sorted.filter(
            (code) =>
              code.toLowerCase().includes(query) ||
              names?.get(code)?.toLowerCase().includes(query) === true
          ),
    [sorted, names, query]
  )
  const grid = useReorderMotion(shown)
  return (
    <WatchlistFrame
      codes={codes}
      list={list}
      store={dayStates}
      onAdd={(code) => {
        setText("")
        onAdd(code)
      }}
      controls={
        codes.length > 0 && (
          <>
            <span
              aria-live="polite"
              className="text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {query !== "" && `${shown.length} of ${codes.length}`}
            </span>
            <WatchlistFilter
              field={field}
              text={text}
              onText={setText}
              onEnter={() => {
                const [only, ...rest] = shown
                if (query !== "" && only !== undefined && rest.length === 0)
                  onSelect(only)
              }}
            />
          </>
        )
      }
      className="min-h-0 flex-1"
      headerClassName="flex-wrap gap-x-3 gap-y-2"
    >
      {(stale) => (
        <div
          ref={grid}
          className={cn(
            "relative grid min-h-0 grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] content-start gap-2 overflow-y-auto",
            stale && "opacity-50"
          )}
        >
          {shown.length === 0 && (
            <div className="col-span-full flex flex-col items-center gap-2 py-4 text-[13px] text-muted-foreground">
              No codes match
              <KButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setText("")
                  field.current?.focus()
                }}
              >
                Clear
              </KButton>
            </div>
          )}
          {shown.map((code) => (
            <WatchedBookView
              key={code}
              code={code}
              name={names?.get(code)}
              pinned={pinned.includes(code)}
              recorded={recorded}
              dayStates={dayStates}
              bookFigures={bookFigures}
              readings={readings}
              books={books}
              onSelect={onSelect}
              onRemove={onRemove}
              onTogglePin={onTogglePin}
            />
          ))}
        </div>
      )}
    </WatchlistFrame>
  )
}
