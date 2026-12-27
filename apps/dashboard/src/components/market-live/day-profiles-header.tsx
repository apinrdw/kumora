// The day profiles' line over the candle chart (spec apinrdw/kumora#1210,
// "Header") and the same figures for a screen reader. The canvas, which works
// them out, tells both.
import { Effect } from "effect"
import { useSyncExternalStore } from "react"

import type { DayFigures, ProfileColumn } from "@/lib/day-profiles"
import { dayFiguresLine, dayFiguresSummary } from "@/lib/day-profiles-header"

import type { ListenerStore } from "./listener-store"

// What the canvas last worked out: the day's figures, none before its first
// lot, and the columns it shows. Undefined for a code with no day
// profiles, an index, and until the canvas is drawn.
export type DayProfilesRead =
  | {
      readonly columns: ReadonlyArray<ProfileColumn>
      readonly figures: DayFigures | undefined
    }
  | undefined

export function DayProfilesHeader({
  store,
}: {
  store: ListenerStore<DayProfilesRead>
}) {
  const read = useSyncExternalStore(store.subscribe, store.get, () => undefined)
  if (read === undefined) return null
  return (
    <>
      <p className="sr-only">
        {Effect.runSync(dayFiguresSummary(read.figures))}
      </p>
      {read.columns.length > 0 && (
        <div className="@container">
          {/* As tall as its longest text at any width, so the plots stay put
              whatever it reads. */}
          <div
            role="group"
            aria-label="Day profiles"
            className="flex min-h-[34px] flex-wrap content-start gap-x-3 text-[11px] leading-[17px] text-muted-foreground tabular-nums @min-[34rem]:min-h-[17px]"
          >
            {Effect.runSync(dayFiguresLine(read.figures)).map((part) => (
              <span key={part}>{part}</span>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
