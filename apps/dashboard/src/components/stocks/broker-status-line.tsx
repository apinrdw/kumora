// The Broker inventory status line (spec apinrdw/kumora#1065, "Status
// line"): one row across the top of the chart and the docked Broker
// summary, naming what they read. With a day hovered or pinned it shows
// that day's open, high, low and close, its change from the close before
// and its volume, with Clear for a pinned day; otherwise the drag
// selection's, with Clear, or the Range's first and last days, its days
// and its price change. Each date opens that recorded day in Market Ocean.
import type { StockCode, WibDate } from "@workspace/relay"
import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { Delta } from "@/components/k/delta"
import { kFocus } from "@/components/k/styles"
import {
  candleFigures,
  type DayCandle,
  type StatusFigures,
} from "@/lib/broker-inventory"
import { count, dayLabel, lots } from "@/lib/format"

const muted = "text-muted-foreground"

// A day, as a link to its recorded day in Market Ocean.
function DayLink({ code, day }: { code: StockCode; day: WibDate }) {
  const label = Effect.runSync(dayLabel(day))
  return (
    <Link
      to="/market-ocean"
      search={{ code, day }}
      aria-label={`Open ${label} in Market Ocean`}
      title="Open in Market Ocean"
      className={cn(
        "decoration-strong rounded-xs font-semibold text-foreground underline underline-offset-[3px]",
        kFocus
      )}
    >
      {label}
    </Link>
  )
}

// A figure after its muted name: `Vol 650`.
function Figure({ name, children }: { name: string; children: string }) {
  return (
    <span className="num">
      <span className={muted}>{name}</span>{" "}
      <span className="font-semibold">{children}</span>
    </span>
  )
}

// A candle's open, high, low and close, or that there was none.
function CandleFigures({ candle }: { candle: DayCandle | undefined }) {
  return candle === undefined ? (
    <span className={muted}>No candle</span>
  ) : (
    <span className="flex flex-wrap gap-x-2">
      {Effect.runSync(candleFigures(candle)).map(({ letter, text }) => (
        <Figure key={letter} name={letter}>
          {text}
        </Figure>
      ))}
    </span>
  )
}

// The lots traded, where there was a candle.
function Volume({ lots: traded }: { lots: number | undefined }) {
  return (
    traded !== undefined && (
      <Figure name="Vol">{Effect.runSync(lots(traded))}</Figure>
    )
  )
}

// The marked day: its candle, change and volume, and Clear while pinned.
function DayStatus({
  code,
  status,
  pinned,
  onUnpin,
}: {
  code: StockCode
  status: Extract<StatusFigures, { kind: "day" }>
  pinned: boolean
  onUnpin: () => void
}) {
  return (
    <>
      <span className={pinned ? "text-primary" : muted}>
        {pinned ? "Pinned" : "Hovered"}
      </span>
      <DayLink code={code} day={status.day} />
      <CandleFigures candle={status.candle} />
      {status.candle !== undefined && <Delta value={status.change} empty="–" />}
      <Volume lots={status.volume} />
      {pinned && <Clear label="Clear the pinned day" onClear={onUnpin} />}
    </>
  )
}

// The selection or the Range: its first and last days, its days and its
// price change, and for a selection the candle its days make, the lots
// they traded and Clear.
function SpanStatus({
  code,
  status,
  onClearSelection,
}: {
  code: StockCode
  status: Extract<StatusFigures, { kind: "selection" | "range" }>
  onClearSelection: () => void
}) {
  const selection = status.kind === "selection"
  return (
    <>
      <span className={selection ? "text-primary" : muted}>
        {selection ? "Selection" : "Range"}
      </span>
      <span className="inline-flex flex-wrap items-baseline gap-x-1">
        <DayLink code={code} day={status.from} />
        {status.to !== status.from && (
          <>
            <span aria-hidden>–</span>
            <DayLink code={code} day={status.to} />
          </>
        )}
      </span>
      <span className={cn("num", muted)}>
        {Effect.runSync(count(status.days, "day", "days"))}
      </span>
      {status.kind === "selection" && <CandleFigures candle={status.candle} />}
      <span className={muted}>
        price <Delta value={status.change} empty="–" />
      </span>
      {status.kind === "selection" && (
        <>
          <Volume lots={status.volume} />
          <Clear label="Clear the selection" onClear={onClearSelection} />
        </>
      )}
    </>
  )
}

// Clear, which returns the status line to what it read before.
function Clear({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClear}
      className={cn(
        "hover:bg-selected rounded-xs px-1.5 font-medium text-primary",
        kFocus
      )}
    >
      Clear
    </button>
  )
}

export function BrokerStatusLine({
  code,
  status,
  pinned,
  onUnpin,
  onClearSelection,
}: {
  code: StockCode
  status: StatusFigures
  // Whether the marked day is pinned, and how to unpin it.
  pinned: boolean
  onUnpin: () => void
  onClearSelection: () => void
}) {
  return (
    <section
      aria-label="Status line"
      className={cn(
        "flex min-h-8 flex-wrap items-baseline gap-x-3 gap-y-1 rounded-sm border px-2.5 py-1.5 text-[13px]",
        pinned || status.kind === "selection"
          ? "border-primary/40"
          : "border-border"
      )}
    >
      {status.kind === "day" ? (
        <DayStatus
          code={code}
          status={status}
          pinned={pinned}
          onUnpin={onUnpin}
        />
      ) : (
        <SpanStatus
          code={code}
          status={status}
          onClearSelection={onClearSelection}
        />
      )}
    </section>
  )
}
