import { IconMinus } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { direction, plain } from "@/lib/format"
import type { Direction } from "@/lib/format"

// ▲ and ▼ mark a percentage change on every page (DESIGN.md, "Delta").
export const DIRECTION = {
  up: { mark: "▲", tone: "text-up", word: "naik" },
  down: { mark: "▼", tone: "text-down", word: "turun" },
  flat: { mark: undefined, tone: "text-neutral", word: "tidak berubah" },
} as const satisfies Record<Direction, unknown>

export type DeltaProps = {
  /** Signed number; the ▲ or ▼, color and the sr-only word derive from it. null renders "—". */
  value: number | null
  /** Pre-formatted text, signed, shown as given without a triangle; defaults to the percentage after its ▲ or ▼. */
  display?: string
  className?: string
}

/** A signed change: ▲ or ▼ + color, plus "naik"/"turun" for screen readers. */
export function Delta({ value, display, className }: DeltaProps) {
  if (value === null) {
    return <span className={cn("num text-muted-foreground", className)}>—</span>
  }
  const d = DIRECTION[Effect.runSync(direction(value))]
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 whitespace-nowrap",
        d.tone,
        className
      )}
    >
      {display ??
        (d.mark === undefined ? (
          <>
            <IconMinus aria-hidden className="size-4 shrink-0" stroke={1.75} />
            {Effect.runSync(plain(0, 2))}%
          </>
        ) : (
          <>
            <span aria-hidden className="text-[0.8em]">
              {d.mark}
            </span>
            {Effect.runSync(plain(Math.abs(value), 2))}%
          </>
        ))}
      <span className="sr-only"> {d.word}</span>
    </span>
  )
}
