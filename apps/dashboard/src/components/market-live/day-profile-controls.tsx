// The day profiles' controls in the candle chart's title row (spec
// apinrdw/kumora#1210, "Controls and settings"): a toggle for each column, and
// the TPO block's length while that column shows.
import { Toggle } from "@ui-sdk/react/toggle"
import { cn } from "@workspace/ui/lib/utils"
import { useSyncExternalStore } from "react"

import { KSegmentedControl } from "@/components/k/segmented-control"
import { kFocus } from "@/components/k/styles"
import {
  BLOCK_MINUTES,
  COLUMN_NAME,
  PROFILE_COLUMNS,
  type ProfileColumn,
} from "@/lib/day-profiles"

import type { DayProfilesRead } from "./day-profiles-header"
import type { ListenerStore } from "./listener-store"
import { useChartSettings } from "./use-chart-settings"

const BLOCK_OPTIONS = BLOCK_MINUTES.map((value) => ({
  value,
  label: `${value}m`,
}))

/**
 * A column the viewer chose is pressed as chosen, which a held chart takes up
 * only once let go. One never touched is pressed when the canvas shows it: only
 * it knows whether the plot has room. The toggles are disabled until it is drawn.
 */
export function DayProfileControls({
  store,
}: {
  store: ListenerStore<DayProfilesRead>
}) {
  const { settings, change } = useChartSettings()
  const shown = useSyncExternalStore(
    store.subscribe,
    () => store.get()?.columns,
    () => undefined
  )
  const isPressed = (column: ProfileColumn) =>
    shown !== undefined && (settings.columns[column] ?? shown.includes(column))
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
      <div
        role="group"
        aria-label="Day profile columns"
        className="flex items-center gap-1"
      >
        {PROFILE_COLUMNS.map((column) => (
          <Toggle
            key={column}
            disabled={shown === undefined}
            pressed={isPressed(column)}
            onPressedChange={(pressed) =>
              change({ columns: { ...settings.columns, [column]: pressed } })
            }
            className={cn(
              "hover:bg-elevated m-0 h-auto min-w-0 cursor-pointer rounded-md border border-border bg-transparent px-1.5 py-px text-[11px] leading-[inherit] font-normal text-muted-foreground",
              "data-pressed:border-primary data-pressed:bg-transparent data-pressed:text-primary",
              kFocus
            )}
          >
            {COLUMN_NAME[column]}
          </Toggle>
        ))}
      </div>
      {isPressed("tpo") && (
        <KSegmentedControl
          label="TPO block length"
          options={BLOCK_OPTIONS}
          value={settings.block}
          onPick={(block) => change({ block })}
          dense
        />
      )}
    </div>
  )
}
