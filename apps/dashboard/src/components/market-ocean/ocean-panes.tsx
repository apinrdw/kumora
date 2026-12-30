import { IHSG, type RecordedDay, type WibDate } from "@workspace/relay"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { AlertRules, AlertsBell } from "@/components/book-alerts/alerts-header"
import { Delta } from "@/components/k/delta"
import { KStatusPill } from "@/components/k/status-pill"
import {
  useDayState,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import {
  PhaseLabel,
  useMarketPhase,
  useMergedStale,
} from "@/components/market-live/market-conditions"
import { SpeakerToggle } from "@/components/market-live/speaker-toggle"
import type { ListenerStatus } from "@/components/market-live/use-viewer-socket"
import { price } from "@/lib/format"
import { ihsgChange } from "@/lib/market-strip"

// IHSG's last and change from its Day state: live, or the recorded day's at
// the cursor; a dash until it comes, in a place wide enough for both. An index
// frame carries no change, so it is taken against the newest sealed day before
// `date`, the shown day.
function IhsgFigure({
  store,
  sealedDays,
  date,
}: {
  store: DayStateStore
  sealedDays: ReadonlyArray<RecordedDay>
  date: WibDate
}) {
  const state = useDayState(store, IHSG)
  const change =
    state === undefined
      ? undefined
      : (state.change?.percent ??
        Effect.runSync(ihsgChange(state.last, sealedDays, date)))
  return (
    <span
      aria-label="IHSG"
      className="min-w-[10.7em] text-[13px] whitespace-nowrap min-[160rem]:text-lg"
    >
      <span className="text-muted-foreground">IHSG </span>
      {state === undefined ? (
        "—"
      ) : (
        <>
          <span className="tabular-nums">
            {Effect.runSync(price(state.last))}
          </span>{" "}
          <Delta
            value={change}
            empty={null}
            // No taller than the line, which it would else grow by a pixel.
            className="text-[11px] leading-none min-[160rem]:text-sm"
          />
        </>
      )}
    </span>
  )
}

// The market phase, once a viewer socket has told it. A space holds its place
// until then, as wide as its longest name.
function StripPhase() {
  const phase = useMarketPhase()
  return (
    <span className="min-w-[5.9em] whitespace-nowrap">
      {phase === undefined ? "\u00a0" : <PhaseLabel phase={phase} />}
    </span>
  )
}

/**
 * A market pane's freshness pill (the map, the Sonar): Live once its listener's
 * first snapshot is in, Stale while neither market feed arrives or a newer
 * version is out, and Recorded at today's close, as the charts' conditions
 * bar beside it says; the feeds being shut then doesn't make the close stale.
 */
export function PaneFreshness({
  market,
  status,
}: {
  market: "live" | "close"
  status: ListenerStatus
}) {
  const stale = useMergedStale()
  if (market === "close")
    return <KStatusPill status="recorded" reason="Today's close" />
  if (stale || status === "new-version") return <KStatusPill status="stale" />
  return status === "live" ? <KStatusPill status="live" /> : null
}

/**
 * The strip across the top (spec apinrdw/kumora#908): the page's title and
 * IHSG, the market's `figures` and phase, both of the live day alone, the
 * trading days, Alert rules, the bell and the sweep sound's Speaker toggle;
 * `alert` under it, the reload prompt once a newer viewer protocol is out.
 *
 * It is as tall in the server's render as with a full day's figures, at every
 * width: each part's place is held until it comes, and the figures and phase
 * break into two lines within their own box. What is under it then stays put as
 * they come in, a chart under a finger among it. The trading days go on to the
 * next line where this one hasn't the room for a date.
 */
// Decision: Market Ocean's header keeps one height while its day loads
// (apps/dashboard/docs/adr/0208-market-ocean-s-header-keeps-one-height-while-its-day-loads.md)
export function OceanStrip({
  dayStates,
  figures,
  days,
  sealedDays,
  date,
  alert,
}: {
  dayStates: DayStateStore
  figures: ReactNode
  days: ReactNode
  // The sealed days and the shown date, for IHSG's change.
  sealedDays: ReadonlyArray<RecordedDay>
  date: WibDate
  alert: ReactNode
}) {
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:gap-x-4">
        <h1 className="text-2xl font-bold min-[160rem]:text-3xl">
          Market Ocean
        </h1>
        <IhsgFigure store={dayStates} sealedDays={sealedDays} date={date} />
        {figures !== undefined && (
          <div className="flex grow-99 basis-full flex-wrap items-baseline gap-x-3.5 gap-y-1 text-xs sm:max-w-max sm:basis-62 min-[160rem]:text-base">
            {figures}
            <StripPhase />
          </div>
        )}
        <div className="min-w-0 flex-1 basis-18 min-[22.5rem]:basis-28 sm:basis-33">
          {days}
        </div>
        <div className="flex items-center gap-2">
          <AlertRules />
          <AlertsBell />
          <SpeakerToggle />
        </div>
      </header>
      {alert}
    </>
  )
}

// A pane's place with nothing to show in it, and why.
function PaneNote({
  label,
  title,
  why,
}: {
  label: string
  title: string
  why: string
}) {
  return (
    <section
      aria-label={label}
      className="flex min-h-40 flex-1 flex-col items-center justify-center rounded-lg border border-border bg-card p-4 text-center text-[13px] text-muted-foreground"
    >
      <p className="font-semibold text-foreground">{title}</p>
      <p>{why}</p>
    </section>
  )
}

// A pane that shows the live day only, on a recorded day: All codes, the
// market map.
export function LiveDayOnly({ label }: { label: string }) {
  return (
    <PaneNote
      label={label}
      title="Live day only"
      why={`${label} shows today, live or at its close.`}
    />
  )
}
