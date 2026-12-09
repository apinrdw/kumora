// The Order Book Sonar's scanner (spec apinrdw/kumora#517, "The scanner"),
// in Market Ocean's Sonar pane (apinrdw/kumora#913): the Bid-heavy and
// Offer-heavy halves, the codes at a limit under them, each row with its last
// book or order flow event's chip.
import {
  heavySideOf,
  type BookEventSide,
  type BookReadings,
  type StockCode,
} from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { IconStarFilled } from "@tabler/icons-react"
import { DateTime, Effect } from "effect"
import { memo, useSyncExternalStore } from "react"

import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import { HeavySideChip } from "@/components/market-live/heavy-side-chip"
import { EventChip } from "@/components/market-live/event-mark"
import { signed, wibClock } from "@/lib/format"
import {
  isStale,
  rankedFigure,
  RECENT_EVENTS_MS,
  type CodeEvents,
  type RankKey,
  type Scan,
} from "@/lib/order-book-radar"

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
 * What a row's click does: it selects its code for all of Market Ocean,
 * whose order book shows the code's levels, and `selected`'s row is marked.
 */
export interface RowPick {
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
// mark, and its minute where the row gives it room (from the half's 34rem);
// its name and detail on hover.
function LastEvent({
  events,
  now,
}: {
  events: CodeEvents | undefined
  now: number
}) {
  const event = events?.last
  const recent =
    event !== undefined &&
    now - DateTime.toEpochMillis(event.at) < RECENT_EVENTS_MS
  return (
    <span aria-label="Last event" className="text-right whitespace-nowrap">
      {recent && (
        <>
          <EventChip event={event} inPane />
          <span className="ml-1 hidden text-[10px] text-muted-foreground @[34rem]:inline">
            {Effect.runSync(wibClock(DateTime.toEpochMillis(event.at)))}
          </span>
        </>
      )}
    </span>
  )
}

// The row's heavy side chip, if any. The halves hold no code at a limit
// (`scan`).
function HeavySideCell({ readings }: { readings: BookReadings }) {
  const heavy = Effect.runSync(heavySideOf(readings, undefined))
  return (
    <span className="hidden justify-start @[26rem]:flex">
      {heavy !== undefined && <HeavySideChip heavy={heavy} />}
    </span>
  )
}

// One side's best levels: price, lots and orders over a bar of its lots.
interface RowProps {
  readonly code: StockCode
  readonly half: Half
  readonly readings: BookReadingsStore
  readonly rankBy: RankKey
  readonly marketNow: number
  readonly watched: boolean
  readonly events: CodeEvents | undefined
  readonly selected: boolean
  readonly onSelect: (code: StockCode) => void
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
}: Pick<
  RowProps,
  "code" | "half" | "rankBy" | "marketNow" | "watched" | "events"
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
      <HeavySideCell readings={readings} />
      <span
        aria-label="Ranked by"
        className="hidden text-right text-muted-foreground tabular-nums @[34rem]:block"
      >
        {Effect.runSync(rankedFigure(readings, rankBy, marketNow, events))}
      </span>
      <LastEvent events={events} now={marketNow} />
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
  selected,
  onSelect,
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
      {/* The columns follow the half, as narrow as its pane. */}
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(code)}
        className={cn(
          "hover:bg-elevated grid w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px]",
          "grid-cols-[64px_1fr_44px_16px] @[26rem]:grid-cols-[72px_1fr_48px_78px_16px] @[34rem]:grid-cols-[88px_1fr_52px_78px_100px_64px]",
          selected && "bg-selected"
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
        />
      </button>
    </li>
  )
})

// The two halves, side by side, stacked in a narrow pane; the order holds
// while the pointer is over them.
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
      className="@container/halves flex min-w-0 flex-col gap-2.5"
    >
      {/* Side by side from the pane's 42rem. */}
      <div className="grid grid-cols-1 gap-2.5 @2xl/halves:grid-cols-2">
        {HALVES.map(({ half, title, tone }) => (
          <section
            key={half}
            aria-label={title}
            className="bg-surface @container min-w-0 rounded-md border border-border"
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
                  selected={view.pick.selected === code}
                  onSelect={view.pick.onSelect}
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
