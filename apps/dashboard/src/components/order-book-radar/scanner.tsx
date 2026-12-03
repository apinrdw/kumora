// The Order Book Sonar's scanner (spec apinrdw/kumora#517, "The scanner"),
// layout D: the Bid-heavy and Offer-heavy halves, each row unfolding its
// best 5 levels, the codes at a limit under them, each row with its last
// book or order flow event's chip.
import {
  heavySideOf,
  type BookEventSide,
  type BookLevel,
  type BookReadings,
  type StockCode,
} from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { IconStarFilled } from "@tabler/icons-react"
import { DateTime, Effect } from "effect"
import { memo, useSyncExternalStore } from "react"

import { KButton } from "@/components/k/button"
import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import { HeavySideChip } from "@/components/market-live/heavy-side-chip"
import type { OrderBookStore } from "@/components/market-live/order-book-store"
import { EventChip } from "@/components/market-live/event-mark"
import { lots, price, signed, wibClock } from "@/lib/format"
import {
  isStale,
  rankedFigure,
  RECENT_EVENTS_MS,
  type CodeEvents,
  type RankKey,
  type Scan,
} from "@/lib/order-book-radar"

const NEAR_LEVELS = 5

// A scanner half: the codes whose imbalance leans to that book side.
type Half = BookEventSide

const HALVES: ReadonlyArray<{
  readonly half: Half
  readonly title: string
  readonly tone: string
}> = [
  { half: "bid", title: "Bid-heavy", tone: "text-up" },
  { half: "offer", title: "Offer-heavy", tone: "text-down" },
]

export interface RowView {
  readonly readings: BookReadingsStore
  readonly rankBy: RankKey
  readonly marketNow: number
  readonly watchlist: ReadonlySet<StockCode>
  // Each code's book events, as of marketNow.
  readonly events: ReadonlyMap<StockCode, CodeEvents>
  readonly pick: RowPick
}

/**
 * What a row's click does. The Order Book Sonar unfolds the row to its best
 * levels, with the way to Market Live Waves; Market Ocean selects its code
 * for the whole page, whose order book already shows them.
 */
export type RowPick =
  | {
      readonly _tag: "Unfold"
      readonly unfolded: StockCode | undefined
      readonly onUnfold: (code: StockCode | undefined) => void
      readonly book: OrderBookStore | undefined
      readonly onOpen: (code: StockCode) => void
    }
  | {
      readonly _tag: "Select"
      readonly selected: StockCode
      readonly onSelect: (code: StockCode) => void
    }

// The diverging bar, sized by |imbalance|: growing right from the left
// edge in the Bid-heavy half, left from the right edge in the Offer-heavy.
function TugBar({ imbalance, half }: { imbalance: number; half: Half }) {
  return (
    <span className="relative h-3.5 overflow-hidden rounded-xs bg-background">
      <i
        className={cn(
          "absolute inset-y-0",
          half === "bid" ? "bg-up left-0" : "bg-down right-0"
        )}
        style={{ width: `${Math.min(100, Math.abs(imbalance) * 100)}%` }}
      />
    </span>
  )
}

// The row's last event of the last 5 minutes, book or order flow: its
// mark, and its minute where the row gives it room (from 640 px on the
// Sonar, from the half's 34rem when it selects); its name and detail on
// hover.
function LastEvent({
  events,
  now,
  selects,
}: {
  events: CodeEvents | undefined
  now: number
  selects: boolean
}) {
  const event = events?.last
  const recent =
    event !== undefined &&
    now - DateTime.toEpochMillis(event.at) < RECENT_EVENTS_MS
  return (
    <span aria-label="Last event" className="text-right whitespace-nowrap">
      {recent && (
        <>
          <EventChip event={event} inPane={selects} />
          <span
            className={cn(
              "ml-1 hidden text-[10px] text-muted-foreground",
              selects ? "@[34rem]:inline" : "sm:inline"
            )}
          >
            {Effect.runSync(wibClock(DateTime.toEpochMillis(event.at)))}
          </span>
        </>
      )}
    </span>
  )
}

// The row's heavy side chip, if any. The halves hold no code at a limit
// (`scan`).
function HeavySideCell({
  readings,
  selects,
}: {
  readings: BookReadings
  selects: boolean
}) {
  const heavy = Effect.runSync(heavySideOf(readings, undefined))
  return (
    <span
      className={cn("justify-start", selects ? "hidden @[26rem]:flex" : "flex")}
    >
      {heavy !== undefined && <HeavySideChip heavy={heavy} />}
    </span>
  )
}

// One side's best levels: price, lots and orders over a bar of its lots.
function Levels({
  levels,
  most,
  half,
  label,
}: {
  levels: ReadonlyArray<BookLevel>
  most: number
  half: Half
  label: string
}) {
  return (
    <ol aria-label={label} className="flex flex-col gap-px">
      {levels.map((level) => (
        <li
          key={level.price}
          className="relative grid grid-cols-[1fr_64px_36px] gap-1.5 px-1 tabular-nums"
        >
          <b
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 rounded-xs",
              half === "bid" ? "bg-up/15" : "bg-down/15"
            )}
            style={{ width: `${(level.lots / most) * 100}%` }}
          />
          <span className="relative">{Effect.runSync(price(level.price))}</span>
          <span className="relative text-right">
            {Effect.runSync(lots(level.lots))}
          </span>
          <span className="relative text-right text-muted-foreground">
            {level.orders}
          </span>
        </li>
      ))}
    </ol>
  )
}

// The unfolded row: its best 5 levels a side from the code's whole book,
// which the page selected, and the way to Market Live Waves.
function Unfolded({
  code,
  book,
  onOpen,
}: {
  code: StockCode
  book: OrderBookStore | undefined
  onOpen: (code: StockCode) => void
}) {
  const held = useSyncExternalStore(
    (listener) => book?.subscribe(listener) ?? (() => undefined),
    () => book?.book(),
    () => undefined
  )
  const levels =
    held?._tag === "OrderBook"
      ? {
          bids: held.bids.slice(0, NEAR_LEVELS),
          offers: held.offers.slice(0, NEAR_LEVELS),
        }
      : undefined
  const most = Math.max(
    1,
    ...(levels?.bids ?? []).map((level) => level.lots),
    ...(levels?.offers ?? []).map((level) => level.lots)
  )
  return (
    <div className="flex flex-col gap-2 border-t border-border px-2.5 py-2 text-[12px]">
      {levels === undefined ? (
        <p className="text-muted-foreground">Loading the book…</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Levels
            levels={levels.bids}
            most={most}
            half="bid"
            label={`${code} best bids`}
          />
          <Levels
            levels={levels.offers}
            most={most}
            half="offer"
            label={`${code} best offers`}
          />
        </div>
      )}
      <KButton
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => onOpen(code)}
      >
        Open {code} in Market Live Waves
      </KButton>
    </div>
  )
}

interface RowProps {
  readonly code: StockCode
  readonly half: Half
  readonly readings: BookReadingsStore
  readonly rankBy: RankKey
  readonly marketNow: number
  readonly watched: boolean
  readonly events: CodeEvents | undefined
  // Whether a click selects the code rather than unfolding the row.
  readonly selects: boolean
  // Unfolded, or selected.
  readonly active: boolean
  readonly onUnfold: ((code: StockCode | undefined) => void) | undefined
  readonly onSelect: ((code: StockCode) => void) | undefined
  // The selected code's book, for the unfolded row only.
  readonly book: OrderBookStore | undefined
  readonly onOpen: ((code: StockCode) => void) | undefined
}

// A row's cells: its code, the tug bar, the imbalance, the heavy side, the
// ranked-by figure and the last event.
function RowCells({
  code,
  half,
  readings,
  rankBy,
  marketNow,
  watched,
  events,
  selects,
}: Pick<
  RowProps,
  "code" | "half" | "rankBy" | "marketNow" | "watched" | "events" | "selects"
> & { readonly readings: BookReadings }) {
  const imbalance = readings.imbalance ?? 0
  return (
    <>
      {/* A code too long for its column truncates; the star never
          shrinks away beside it. */}
      <span className="flex min-w-0 items-center gap-1 font-bold tracking-[0.02em]">
        <span className="truncate">{code}</span>
        {watched && (
          <IconStarFilled
            aria-label="On the watchlist"
            className="size-3 shrink-0 text-primary"
          />
        )}
      </span>
      <TugBar imbalance={imbalance} half={half} />
      <span
        aria-label="Imbalance"
        className={cn(
          "text-right tabular-nums",
          half === "bid" ? "text-up" : "text-down"
        )}
      >
        {Effect.runSync(signed(imbalance * 100, 0))}%
      </span>
      <HeavySideCell readings={readings} selects={selects} />
      <span
        aria-label="Ranked by"
        className={selects ? RANKED_POOL : RANKED_PAGE}
      >
        {Effect.runSync(rankedFigure(readings, rankBy, marketNow, events))}
      </span>
      <LastEvent events={events} now={marketNow} selects={selects} />
    </>
  )
}

// A row selects its own code's readings, so a delta re-renders only the
// rows whose codes it carries; the memo skips the rest when the page
// re-renders.
const Row = memo(function Row({
  code,
  half,
  readings: store,
  rankBy,
  marketNow,
  watched,
  events,
  selects,
  active,
  onUnfold,
  onSelect,
  book,
  onOpen,
}: RowProps) {
  const readings = useSyncExternalStore(
    store.subscribe,
    () => store.readingsOf(code),
    () => undefined
  )
  if (readings === undefined) return null
  const stale = Effect.runSync(isStale(readings, marketNow))
  return (
    <li
      data-code={code}
      data-stale={stale || undefined}
      className={cn("border-b border-border", stale && "opacity-50")}
    >
      <button
        type="button"
        {...Effect.runSync(
          rowButton({ code, selects, active, onUnfold, onSelect })
        )}
      >
        <RowCells
          code={code}
          half={half}
          readings={readings}
          rankBy={rankBy}
          marketNow={marketNow}
          watched={watched}
          events={events}
          selects={selects}
        />
      </button>
      {active && onOpen !== undefined && (
        <Unfolded code={code} book={book} onOpen={onOpen} />
      )}
    </li>
  )
})

// A row's button: it selects its code on Market Ocean, whose half is as
// narrow as its pane rather than the window; on the Sonar it unfolds.
const rowButton = ({
  code,
  selects,
  active,
  onUnfold,
  onSelect,
}: Pick<RowProps, "code" | "selects" | "active" | "onUnfold" | "onSelect">) =>
  Effect.succeed(
    selects
      ? {
          "aria-pressed": active,
          onClick: () => onSelect?.(code),
          className: cn(
            ROW_BUTTON,
            "grid-cols-[64px_1fr_44px_16px] @[26rem]:grid-cols-[72px_1fr_48px_78px_16px] @[34rem]:grid-cols-[88px_1fr_52px_78px_100px_64px]",
            active && "bg-selected"
          ),
        }
      : {
          "aria-expanded": active,
          onClick: () => onUnfold?.(active ? undefined : code),
          className: cn(
            ROW_BUTTON,
            "grid-cols-[72px_1fr_44px_78px_16px] sm:grid-cols-[96px_1fr_52px_78px_100px_64px]"
          ),
        }
  )

const RANKED_PAGE =
  "hidden text-right text-muted-foreground tabular-nums sm:block"
const RANKED_POOL =
  "hidden text-right text-muted-foreground tabular-nums @[34rem]:block"

const ROW_BUTTON =
  "hover:bg-elevated grid w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px]"

// A row's part of the page's pick.
const rowPick = (pick: RowPick, code: StockCode) =>
  Effect.succeed(
    pick._tag === "Unfold"
      ? {
          selects: false,
          active: pick.unfolded === code,
          onUnfold: pick.onUnfold,
          onSelect: undefined,
          book: pick.unfolded === code ? pick.book : undefined,
          onOpen: pick.onOpen,
        }
      : {
          selects: true,
          active: pick.selected === code,
          onUnfold: undefined,
          onSelect: pick.onSelect,
          book: undefined,
          onOpen: undefined,
        }
  )

// The two halves, side by side, stacked on a phone; the order holds while
// the pointer is over them.
export function Halves({
  scan,
  view,
  onHover,
}: {
  scan: Scan
  view: RowView
  onHover: (hovering: boolean) => void
}) {
  return (
    <div
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      className={cn(
        "flex min-w-0 flex-col gap-2.5",
        view.pick._tag === "Select" && "@container/halves"
      )}
    >
      {/* Side by side from the page's md, or, selecting in a pane, from the
          pane's 42rem. */}
      <div
        className={cn(
          "grid grid-cols-1 gap-2.5",
          view.pick._tag === "Select"
            ? "@2xl/halves:grid-cols-2"
            : "md:grid-cols-2"
        )}
      >
        {HALVES.map(({ half, title, tone }) => (
          <section
            key={half}
            aria-label={title}
            className={cn(
              "bg-surface min-w-0 rounded-md border border-border",
              view.pick._tag === "Select" && "@container"
            )}
          >
            <h2 className="flex justify-between border-b border-border px-2.5 py-2 text-[13px] font-semibold">
              <span className={tone}>{title}</span>
              <span className="font-normal text-muted-foreground">
                {scan[half].length} codes
              </span>
            </h2>
            <ol aria-label={`${title} codes`}>
              {scan[half].map((code) => (
                <Row
                  key={code}
                  code={code}
                  half={half}
                  readings={view.readings}
                  rankBy={view.rankBy}
                  marketNow={view.marketNow}
                  watched={view.watchlist.has(code)}
                  events={view.events.get(code)}
                  {...Effect.runSync(rowPick(view.pick, code))}
                />
              ))}
            </ol>
          </section>
        ))}
      </div>
      {scan.limits.length > 0 && (
        <p className="text-center text-[12px] text-muted-foreground">
          At a limit, not ranked:{" "}
          {scan.limits.map(({ code, limit }, index) => (
            <span key={code}>
              {index > 0 && ", "}
              <b className="text-foreground">{code}</b> ({limit})
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
