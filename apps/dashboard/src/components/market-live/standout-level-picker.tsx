import { clientRuntime } from "@workspace/client"
import { STANDOUT_LEVELS, type StandoutLevel } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useSyncExternalStore, type ReactNode } from "react"

import { makeStoredValue } from "@/lib/stored-value"

// What a pane lists: the standouts at or under a standout level, or "all",
// every row.
export type LevelFilter = StandoutLevel | "all"

// A pane's standout level kept for this browser under `key`: anything but a
// stored level, or storage blocked, reads as `unpicked`, which is stored as
// nothing. Read with `useStoredLevel`.
export const makeLevelSetting = <Unpicked extends LevelFilter>(
  key: string,
  unpicked: Unpicked
) =>
  makeStoredValue<StandoutLevel | Unpicked>({
    key,
    parse: (raw) =>
      Effect.succeed(
        STANDOUT_LEVELS.find((level) => String(level) === raw) ?? unpicked
      ),
    serialize: (level) =>
      Effect.succeed(level === unpicked ? null : String(level)),
  })

// What a picker reads and writes of a level setting.
interface LevelSetting<Level> {
  readonly subscribe: (listener: () => void) => () => void
  readonly snapshot: () => Level
  readonly write: (level: Level) => Effect.Effect<void>
}

// The level `setting` keeps, as React reads it: `unpicked` on the server.
export const useStoredLevel = <Level,>(
  setting: LevelSetting<Level>,
  unpicked: Level
) => useSyncExternalStore(setting.subscribe, setting.snapshot, () => unpicked)

/**
 * A pane header's small toggle button, outlined in the primary colour while
 * `checked`: a standout level picker's option, or a switch beside it.
 */
export function HeaderChip({
  kind,
  checked,
  onClick,
  className,
  children,
}: {
  kind: "radio" | "switch"
  checked: boolean
  onClick: () => void
  className?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role={kind}
      aria-checked={checked}
      onClick={onClick}
      className={cn(
        "rounded-md border border-border px-1.5 py-px text-[11px] font-normal",
        checked ? "border-primary text-primary" : "hover:bg-elevated",
        className
      )}
    >
      {children}
    </button>
  )
}

/**
 * A pane's standout level picker: a radio group named Standout level, one
 * radio per option, `level` checked, that writes the picked option to
 * `setting`. A standout level reads as its percent, "all" as All.
 */
export function StandoutLevelPicker<Level extends LevelFilter>({
  options,
  level,
  setting,
}: {
  options: ReadonlyArray<Level>
  level: Level
  setting: LevelSetting<Level>
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Standout level"
      className="ml-auto flex gap-0.5"
    >
      {options.map((option) => (
        <HeaderChip
          key={option}
          kind="radio"
          checked={option === level}
          onClick={() => clientRuntime.runSync(setting.write(option))}
          className="tabular-nums"
        >
          {option === "all" ? "All" : `${option}%`}
        </HeaderChip>
      ))}
    </div>
  )
}
