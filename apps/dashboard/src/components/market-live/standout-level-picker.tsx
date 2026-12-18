import { clientRuntime } from "@workspace/client"
import { STANDOUT_LEVELS, type StandoutLevel } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useSyncExternalStore } from "react"

import { makeStoredValue } from "@/lib/stored-value"

// A pane's standout level kept for this browser under `key`: anything but a
// stored level, or storage blocked, reads as `unpicked`, which is stored as
// nothing. Read with `useStoredLevel`.
export const makeLevelSetting = <Unpicked extends StandoutLevel | "all">(
  key: string,
  unpicked: Unpicked
) =>
  Effect.runSync(
    makeStoredValue<StandoutLevel | Unpicked>({
      key,
      parse: (raw) =>
        Effect.succeed(
          STANDOUT_LEVELS.find((level) => String(level) === raw) ?? unpicked
        ),
      serialize: (level) =>
        Effect.succeed(level === unpicked ? null : String(level)),
    })
  )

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
 * A pane's standout level picker: a radio group named Standout level, one
 * radio per option, `level` checked, that writes the picked option to
 * `setting`. A standout level reads as its percent, "all" as All.
 */
export function StandoutLevelPicker<Level extends StandoutLevel | "all">({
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
      className="ml-auto flex gap-0.5 text-[11px] font-normal"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === level}
          onClick={() => clientRuntime.runSync(setting.write(option))}
          className={cn(
            "rounded-md border border-border px-1.5 py-px tabular-nums",
            option === level
              ? "border-primary text-primary"
              : "hover:bg-elevated"
          )}
        >
          {option === "all" ? "All" : `${option}%`}
        </button>
      ))}
    </div>
  )
}
