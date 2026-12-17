import type { StockCode } from "@workspace/relay"
import { useCallback, useState, type ReactNode } from "react"

import { KButton } from "@/components/k/button"
import { KStatusPill } from "@/components/k/status-pill"
import {
  SOURCES,
  TapeList,
  useFramedTape,
  type FramedTapeStore,
} from "@/components/market-live/tape-list"

import { useMergedStale, useRelayGaps } from "./market-conditions"

// The whole-market tape the page's viewer socket fills into `store`
// (selected-code-day.tsx). Clicking a trade selects its code. The header
// holds `controls`: the Speaker toggle, unless the page shows it elsewhere.
export function LiveTape({
  store,
  selected,
  onSelect,
  controls,
}: {
  store: FramedTapeStore
  selected: StockCode
  onSelect: (code: StockCode) => void
  controls?: ReactNode
}) {
  const { tape, frame } = useFramedTape(store)
  const stale = useMergedStale()
  const gaps = useRelayGaps()
  return (
    <TapeSection stale={stale} controls={controls}>
      <TapeList
        tape={tape}
        frame={frame}
        live
        selected={selected}
        onSelect={onSelect}
        gaps={gaps}
        className={`${TAPE_HEIGHT} ${stale ? "opacity-50" : ""}`}
      />
    </TapeSection>
  )
}

// The reload alert for the page named `page`, shown once `outdated` is
// called: the viewer socket closed with 4426 and the page stops updating
// until reloaded.
export function useNewVersion(page = "Market Ocean") {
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

export const TAPE_HEIGHT = "h-[min(70vh,640px)]"

// The tape's panel: its heading, `controls` (the live tape's Speaker
// toggle), the sources legend, then `children`.
export function TapeSection({
  stale = false,
  controls,
  children,
}: {
  stale?: boolean
  controls?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      aria-label="Running trades"
      data-stale={stale || undefined}
      className="flex flex-col gap-2"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            Running trades
            {stale && <KStatusPill status="stale" />}
          </h2>
          {controls}
        </div>
        <ul
          aria-label="Sources"
          className="flex gap-3 text-[11px] text-muted-foreground"
        >
          {SOURCES.map(({ source, label, dot }) => (
            <li key={source} className="inline-flex items-center gap-1">
              <span className={`size-1.5 rounded-full ${dot}`} />
              {label}
            </li>
          ))}
        </ul>
      </header>
      {children}
    </section>
  )
}
