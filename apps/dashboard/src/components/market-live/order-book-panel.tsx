import type { BookEvent, BookLevel, OrderBook } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, DateTime } from "effect"
import { useSyncExternalStore, type ReactNode } from "react"

import { KMeter } from "@/components/k/meter"
import { kFocus } from "@/components/k/styles"
import type {
  OrderQueueLevel,
  ShownLevel,
} from "@/components/order-queue/order-queue-panel"
import { FEED_LABEL } from "@/lib/feed-label"
import { compact, plain, tapeTime } from "@/lib/format"

import { LadderMarks, LadderMarksLegend } from "./book-events"
import type { BookFiguresStore } from "./book-figures-store"
import { BookMeters } from "./book-meters"
import { DayFigures } from "./day-figures"
import type { DayStateStore } from "./day-state-store"
import { StaleSince, useMergedStale } from "./market-conditions"
import type { HeldBook, OrderBookStore } from "./order-book-store"
import { priceTone } from "./price-tone"

// The ladder shows 10 levels a side; the depth curve draws 20 (spec
// apinrdw/kumora#138, "Order book").
const LADDER_LEVELS = 10

const PROVENANCE = {
  Stockbit: FEED_LABEL.Stockbit,
  Ajaib: `${FEED_LABEL.Ajaib} (fallback)`,
} as const

// A lot figure with its bar behind it, scaled to the largest level shown:
// bids grow from the right edge, offers from the left.
const lotBar = (level: BookLevel, largest: number, side: "bid" | "offer") =>
  Effect.sync(() => ({
    background: `linear-gradient(to ${side === "bid" ? "left" : "right"}, color-mix(in oklab, var(--semantic-${side === "bid" ? "up" : "down"}) 18%, transparent) ${(level.lots / largest) * 100}%, transparent 0)`,
  }))

// A level's lots per order, in whole lots; none without orders.
const perOrder = (level: BookLevel | undefined) =>
  level && level.orders > 0
    ? Effect.runSync(plain(Math.round(level.lots / level.orders)))
    : undefined

// The Lot/Ord columns, shown from a ladder 16rem wide: below it, as in
// Market Ocean's book column at 2560 px, the ladder keeps its 6 columns and
// a Freq cell's tooltip tells its level's lots per order.
const PER_ORDER = "hidden @[16rem]/ladder:table-cell"

const PER_ORDER_HEADER = (
  <abbr title="Lots per order" className="no-underline">
    Lot/
    <br />
    Ord
  </abbr>
)

const perOrderTip = (level: BookLevel | undefined) => {
  const figure = perOrder(level)
  return figure === undefined ? undefined : `${figure} lots per order`
}

const CURVE_WIDTH = 360
const CURVE_HEIGHT = 64

const cumulative = (levels: ReadonlyArray<BookLevel>) =>
  Effect.sync(() => {
    let lots = 0
    return levels.map((level) => ({
      price: level.price,
      lots: (lots += level.lots),
    }))
  })

// The order book curve's two SVG areas, bids and offers, on one price and lot scale.
const curveAreas = Effect.fnUntraced(function* (book: OrderBook) {
  const bids = yield* cumulative(book.bids)
  const offers = yield* cumulative(book.offers)
  const low = bids.at(-1)?.price ?? offers[0]?.price ?? 0
  const high = offers.at(-1)?.price ?? bids[0]?.price ?? 0
  const most = Math.max(bids.at(-1)?.lots ?? 0, offers.at(-1)?.lots ?? 0, 1)
  const x = (price: number) => ((price - low) / (high - low || 1)) * CURVE_WIDTH
  const y = (lots: number) => CURVE_HEIGHT - (lots / most) * (CURVE_HEIGHT - 4)
  const area = (points: ReadonlyArray<{ price: number; lots: number }>) =>
    points.length === 0
      ? ""
      : `M${x(points[0]!.price)},${CURVE_HEIGHT} ${points
          .map((point) => `L${x(point.price)},${y(point.lots)}`)
          .join(" ")} L${x(points.at(-1)!.price)},${CURVE_HEIGHT} Z`
  return { bids: area(bids), offers: area(offers) }
})

// Cumulative lots over price: bids green from the left, offers red to the
// right, over the 20 levels a side the book carries.
function DepthCurve({ book }: { book: OrderBook }) {
  const areas = Effect.runSync(curveAreas(book))
  return (
    <svg
      viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Cumulative depth, 20 levels a side"
      className="h-16 w-full"
    >
      <path
        d={areas.bids}
        fill="color-mix(in oklab, var(--semantic-up) 25%, transparent)"
        stroke="var(--semantic-up)"
      />
      <path
        d={areas.offers}
        fill="color-mix(in oklab, var(--semantic-down) 25%, transparent)"
        stroke="var(--semantic-down)"
      />
    </svg>
  )
}

// Bid and offer lots across the whole book, and the bids' share.
function Totals({ book }: { book: OrderBook }) {
  const total = book.bidLots + book.offerLots
  const bidShare = total === 0 ? 50 : (book.bidLots / total) * 100
  return (
    <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
      <div className="flex justify-between tabular-nums">
        <span>
          Bid <b className="text-up">{Effect.runSync(compact(book.bidLots))}</b>{" "}
          lots · {Effect.runSync(plain(bidShare))}%
        </span>
        <span>
          Offer{" "}
          <b className="text-down">{Effect.runSync(compact(book.offerLots))}</b>{" "}
          lots
        </span>
      </div>
      <KMeter label="Bid share" value={Math.round(bidShare)} shape="split" />
    </div>
  )
}

// Where a level's Order queue opens from: its price and lot cells become
// buttons, the open level's pressed.
interface LevelOpening {
  // `from`: the cell clicked, where focus returns when the queue closes.
  readonly onLevel: (level: OrderQueueLevel, from: HTMLElement) => void
  readonly picked: ShownLevel | undefined
}

// A level's price or lot figure: a button opening its Order queue when the
// ladder opens one, else the bare figure.
function LevelFigure({
  opening,
  side,
  level,
  lots,
  children,
}: {
  opening: LevelOpening | undefined
  side: OrderQueueLevel["side"]
  level: BookLevel
  lots?: boolean
  children: ReactNode
}) {
  if (opening === undefined) return children
  const price = Effect.runSync(plain(level.price))
  const pressed =
    opening.picked?.price === level.price &&
    (opening.picked.side ?? side) === side
  return (
    <button
      type="button"
      aria-label={
        lots === true
          ? `Order queue, lots at ${side} ${price}`
          : `Order queue at ${side} ${price}`
      }
      aria-pressed={pressed}
      onClick={(event) =>
        opening.onLevel({ side, price: level.price }, event.currentTarget)
      }
      className={cn(
        "cursor-pointer rounded-xs px-0.5 hover:underline aria-pressed:bg-primary/15 aria-pressed:ring-1 aria-pressed:ring-primary",
        kFocus
      )}
    >
      {children}
    </button>
  )
}

// With `marks`, each level shows its recent book events, under a legend.
// With `opening`, each level's price and lot open its Order queue.
function Ladder({
  book,
  marks,
  opening,
}: {
  book: OrderBook
  marks: ReadonlyArray<BookEvent> | undefined
  opening: LevelOpening | undefined
}) {
  const rows = Array.from(
    { length: LADDER_LEVELS },
    (_, index) => [book.bids[index], book.offers[index]] as const
  )
  const largest = Math.max(
    1,
    ...rows.flatMap(([bid, offer]) => [bid?.lots ?? 0, offer?.lots ?? 0])
  )
  const tone = (level: BookLevel | undefined) =>
    level && Effect.runSync(priceTone(level.price, book.previousClose))
  return (
    <>
      <div className="@container/ladder">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="text-[10px] tracking-[0.08em] text-muted-foreground uppercase">
            <tr className="h-6">
              <th
                className={cn(
                  PER_ORDER,
                  "pl-1 text-right leading-tight font-medium"
                )}
              >
                {PER_ORDER_HEADER}
              </th>
              <th className="pl-1 text-right font-medium">Freq</th>
              <th className="text-right font-medium">Lot</th>
              <th className="pr-2 text-right font-medium">Bid</th>
              <th className="pl-2 text-left font-medium">Offer</th>
              <th className="text-left font-medium">Lot</th>
              <th className="pr-1 text-left font-medium">Freq</th>
              <th
                className={cn(
                  PER_ORDER,
                  "pr-1 text-left leading-tight font-medium"
                )}
              >
                {PER_ORDER_HEADER}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([bid, offer], index) => (
              <tr key={index} className="h-[22px]">
                <td
                  className={cn(
                    PER_ORDER,
                    "pl-1 text-right text-muted-foreground"
                  )}
                >
                  {perOrder(bid)}
                </td>
                <td
                  className="pl-1 text-right text-muted-foreground"
                  title={perOrderTip(bid)}
                >
                  {bid && Effect.runSync(plain(bid.orders))}
                </td>
                <td
                  className="text-right"
                  style={bid && Effect.runSync(lotBar(bid, largest, "bid"))}
                >
                  {bid && (
                    <LadderMarks
                      events={marks ?? []}
                      side="bid"
                      price={bid.price}
                    />
                  )}
                  {bid && (
                    <LevelFigure opening={opening} side="bid" level={bid} lots>
                      {Effect.runSync(plain(bid.lots))}
                    </LevelFigure>
                  )}
                </td>
                <td
                  className={cn(
                    "pr-2 text-right font-semibold",
                    tone(bid),
                    index === 0 && "underline decoration-dotted"
                  )}
                >
                  {bid && (
                    <LevelFigure opening={opening} side="bid" level={bid}>
                      {Effect.runSync(plain(bid.price))}
                    </LevelFigure>
                  )}
                </td>
                <td
                  className={cn(
                    "pl-2 font-semibold",
                    tone(offer),
                    index === 0 && "underline decoration-dotted"
                  )}
                >
                  {offer && (
                    <LevelFigure opening={opening} side="offer" level={offer}>
                      {Effect.runSync(plain(offer.price))}
                    </LevelFigure>
                  )}
                </td>
                <td
                  style={
                    offer && Effect.runSync(lotBar(offer, largest, "offer"))
                  }
                >
                  {offer && (
                    <LevelFigure
                      opening={opening}
                      side="offer"
                      level={offer}
                      lots
                    >
                      {Effect.runSync(plain(offer.lots))}
                    </LevelFigure>
                  )}
                  {offer && (
                    <LadderMarks
                      events={marks ?? []}
                      side="offer"
                      price={offer.price}
                    />
                  )}
                </td>
                <td
                  className="pr-1 text-muted-foreground"
                  title={perOrderTip(offer)}
                >
                  {offer && Effect.runSync(plain(offer.orders))}
                </td>
                <td className={cn(PER_ORDER, "pr-1 text-muted-foreground")}>
                  {perOrder(offer)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {marks !== undefined && <LadderMarksLegend />}
    </>
  )
}

// The selected code's order book as an IDX ladder, live from the viewer
// socket through `store`, under the code's day figures and Net flow from
// `dayStates` and `bookFigures`, and with its depth curve and totals
// underneath. On a recorded day,
// `recorded`: the stored frame in force, headed by its time, and
// `notRecorded` inside a relay gap. With `marks`, the ladder marks the
// levels' recent book events, under a legend. With `onLevel`, a level's
// price and lot open its Order queue, the `picked` level's shown pressed.
export function OrderBookPanel({
  store,
  dayStates,
  bookFigures,
  recorded = false,
  notRecorded = false,
  marks,
  onLevel,
  picked,
}: {
  store: OrderBookStore
  dayStates: DayStateStore
  bookFigures: BookFiguresStore
  recorded?: boolean
  notRecorded?: boolean
  marks?: ReadonlyArray<BookEvent> | undefined
  onLevel?: (level: OrderQueueLevel, from: HTMLElement) => void
  picked?: ShownLevel | undefined
}) {
  const book = useSyncExternalStore(
    store.subscribe,
    store.book,
    () => undefined
  )
  // Both feeds down: the last good book stays, dimmed under a warning border.
  const stale = useMergedStale()
  const dim = stale ? "opacity-60" : undefined
  return (
    <section
      aria-label="Order book"
      data-stale={stale || undefined}
      className={cn(
        "flex flex-col gap-2",
        stale && "border-warning rounded-md border p-2"
      )}
    >
      {/* Wraps the feed or frame tag under the code in Market Ocean's 217 px
          column at 2560 px; Live Waves' book is wide enough for one line. */}
      <header className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <h2 className="text-sm font-semibold">Order book</h2>
        <span className="text-sm font-bold">{store.code}</span>
        {stale && book?._tag === "OrderBook" && <StaleSince at={book.at} />}
        {recorded && !notRecorded && book?._tag === "OrderBook" && (
          <span className="ml-auto text-[11px] text-muted-foreground">
            Recorded frame ·{" "}
            {Effect.runSync(tapeTime(DateTime.toEpochMillis(book.at)))}
          </span>
        )}
        {!recorded && book?._tag === "OrderBook" && (
          <span className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">
            <i
              className={cn(
                "size-1.5 rounded-full",
                book.provenance === "Stockbit" ? "bg-info" : "bg-warning"
              )}
            />
            {PROVENANCE[book.provenance]}
          </span>
        )}
      </header>
      <DayFigures
        dayStates={dayStates}
        bookFigures={bookFigures}
        code={store.code}
        withLast
        className={dim}
      />
      <BookMeters store={bookFigures} code={store.code} className={dim} />
      <BookBody
        book={book}
        notRecorded={notRecorded}
        dim={dim}
        marks={marks}
        opening={onLevel === undefined ? undefined : { onLevel, picked }}
      />
    </section>
  )
}

// The ladder, depth curve and totals, or why there are none.
function BookBody({
  book,
  notRecorded,
  dim,
  marks,
  opening,
}: {
  book: HeldBook
  notRecorded: boolean
  dim: string | undefined
  marks: ReadonlyArray<BookEvent> | undefined
  opening: LevelOpening | undefined
}) {
  if (notRecorded || book?._tag !== "OrderBook")
    return (
      <p className="py-6 text-center text-[13px] text-muted-foreground">
        {notRecorded
          ? "Not recorded"
          : book === undefined
            ? "No data yet."
            : "Indices have no order book."}
      </p>
    )
  return (
    <div className={cn("flex flex-col gap-2", dim)}>
      <Ladder book={book} marks={marks} opening={opening} />
      <DepthCurve book={book} />
      <Totals book={book} />
    </div>
  )
}
