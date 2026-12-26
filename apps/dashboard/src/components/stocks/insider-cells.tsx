// What the Insider tab's rows and their transactions show alike.
import { WibDate } from "@workspace/relay"
import type { TooltipController } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Schema } from "effect"

import { kFocus } from "@/components/k/styles"
import { NONE } from "@/lib/format"
import { dayDateLabel } from "@/lib/stock-page-display"

export type Tip = TooltipController<string>

// A tooltip trigger drawn as its own text or badge, with the focus ring:
// once hydrated, ui-sdk styles every trigger as a bordered button.
export const PLAIN_TRIGGER = cn(
  "h-auto cursor-default rounded-xs border-0 bg-transparent p-0 text-inherit [font:inherit]",
  kFocus
)

export const isRealDay = Schema.is(WibDate)

// A date that isn't real, which marks its row as not adding up, as filed.
export const day = (date: string | undefined) =>
  date !== undefined && isRealDay(date)
    ? dayDateLabel(date)
    : Effect.succeed(date ?? NONE)
