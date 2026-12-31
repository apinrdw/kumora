import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import {
  CHANGE_GLYPH,
  CHANGE_TONE,
  changePercent,
  directionTone,
  direction,
} from "@/lib/format"
import type { Direction } from "@/lib/format"

const WORD = {
  up: "up",
  down: "down",
  flat: "unchanged",
} as const satisfies Record<Direction, string>

export type DeltaProps = {
  /** A signed change; its triangle, colour and sr-only word derive from it. */
  value: number | null | undefined
  /** The change's size without its direction; defaults to `1.23%`. */
  size?: (value: number) => Effect.Effect<string>
  /** What an absent change shows; defaults to "—". */
  empty?: ReactNode
  className?: string
}

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
/** A change: ▲ 1.23% in green, ▼ 1.23% in red, a muted 0.00%, plus "up", "down" or "unchanged" for screen readers. */
export function Delta({
  value,
  size = changePercent,
  empty = "—",
  className,
}: DeltaProps) {
  if (value == null) {
    return empty === null ? null : (
      <span className={cn("num text-muted-foreground", className)}>
        {empty}
      </span>
    )
  }
  const towards = Effect.runSync(direction(value))
  const glyph = CHANGE_GLYPH[towards]
  return (
    <span
      className={cn(
        "num whitespace-nowrap",
        Effect.runSync(directionTone(value)),
        className
      )}
    >
      {glyph !== "" && <span aria-hidden>{glyph} </span>}
      {Effect.runSync(size(value))}
      <span className="sr-only"> {WORD[towards]}</span>
    </span>
  )
}

/** A figure marked by the way it moved, as a change is: ▲ 53.45% in green. */
export function Moved({
  towards,
  children,
}: {
  towards: Direction | undefined
  children: ReactNode
}) {
  if (towards === undefined) return children
  const glyph = CHANGE_GLYPH[towards]
  return (
    <span className={CHANGE_TONE[towards]}>
      {glyph !== "" && <span aria-hidden>{glyph} </span>}
      {children}
    </span>
  )
}
