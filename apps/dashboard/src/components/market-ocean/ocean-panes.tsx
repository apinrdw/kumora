import { StockCode } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useId, type ReactNode } from "react"

import { AlertRules, AlertsBell } from "@/components/book-alerts/alerts-header"
import { Delta } from "@/components/k/delta"
import {
  useDayState,
  type DayStateStore,
} from "@/components/market-live/day-state-store"
import { PanelTabs } from "@/components/market-live/panel-tabs"
import { SpeakerToggle } from "@/components/market-live/speaker-toggle"
import { price } from "@/lib/format"
import type { Pane } from "@/lib/market-ocean-search"

// The index the strip shows, watched beside the watchlist.
export const IHSG = StockCode.make("IHSG")

// IHSG's last and change from its Day state: live, or the recorded day's at
// the cursor; a dash until it comes.
function IhsgFigure({ store }: { store: DayStateStore }) {
  const state = useDayState(store, IHSG)
  return (
    <span aria-label="IHSG" className="text-[13px] whitespace-nowrap">
      <span className="text-muted-foreground">IHSG </span>
      {state === undefined ? (
        "—"
      ) : (
        <>
          <span className="tabular-nums">
            {Effect.runSync(price(state.last))}
          </span>{" "}
          {state.change !== undefined && (
            <Delta value={state.change.percent} className="text-[11px]" />
          )}
        </>
      )}
    </span>
  )
}

/**
 * The strip across the top (spec apinrdw/kumora#908): the page's title and
 * IHSG, the market's `figures`, the trading days, Alert rules, the bell and the sweep sound's
 * Speaker toggle; `alert` under it, the reload prompt once a newer viewer
 * protocol is out.
 */
export function OceanStrip({
  dayStates,
  figures,
  days,
  alert,
}: {
  dayStates: DayStateStore
  figures: ReactNode
  days: ReactNode
  alert: ReactNode
}) {
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-2xl font-bold">Market Ocean</h1>
        <IhsgFigure store={dayStates} />
        {figures}
        <div className="min-w-0 flex-1">{days}</div>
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

const FLOW_PANES: ReadonlyArray<Pane> = ["allCodes", "tape"]
const FLOW_NAMES: Record<Pane, string> = {
  allCodes: "All codes",
  tape: "Running trades",
}

/**
 * All codes and Running trades as tabs, `pane` shown, else All codes. The
 * hidden one stays mounted (hidden by CSS), so the tape keeps the page's
 * viewer socket open whichever tab shows.
 */
export function FlowTabs({
  pane,
  onPane,
  allCodes,
  tape,
}: {
  pane: Pane | undefined
  onPane: (pane: Pane) => void
  allCodes: ReactNode
  tape: ReactNode
}) {
  const id = useId()
  const shown = pane ?? "allCodes"
  const content: Record<Pane, ReactNode> = { allCodes, tape }
  return (
    <>
      <PanelTabs
        label="Market flow"
        panels={FLOW_PANES}
        shown={shown}
        names={FLOW_NAMES}
        id={id}
        onPanel={onPane}
        className=""
      />
      {FLOW_PANES.map((name) => (
        <div
          key={name}
          id={`${id}-${name}`}
          role="tabpanel"
          aria-label={FLOW_NAMES[name]}
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col *:flex-1",
            name !== shown && "hidden"
          )}
        >
          {content[name]}
        </div>
      ))}
    </>
  )
}

// A pane that shows the live day only, on a recorded day: All codes, the
// market map.
export function LiveDayOnly({ label }: { label: string }) {
  return (
    <section
      aria-label={label}
      className="flex min-h-40 flex-1 flex-col items-center justify-center rounded-lg border border-border bg-card p-4 text-center text-[13px] text-muted-foreground"
    >
      <p className="font-semibold text-foreground">Live day only</p>
      <p>{label} shows today, live or at its close.</p>
    </section>
  )
}

// An empty place for a pane that a later change fills: the market map and
// the Order Book Sonar.
export function PanePlaceholder({ label }: { label: string }) {
  return (
    <section
      aria-label={label}
      data-placeholder
      className="min-h-40 flex-1 rounded-lg border border-dashed border-border"
    />
  )
}
