import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { directionTone, rupiahShort, sign } from "@/lib/format"

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
/** A net is a balance: its sign and colour, no triangle. */
export function Net({ value }: { value: number }) {
  return (
    <span
      className={cn("whitespace-nowrap", Effect.runSync(directionTone(value)))}
    >
      {Effect.runSync(sign(value))}
      {Effect.runSync(rupiahShort(value))}
    </span>
  )
}

/** A net's direction in words, to go beside its sign and colour. */
export function NetWord({ value }: { value: number }) {
  return (
    <span className="ml-1.5 font-sans text-[12px] font-normal text-muted-foreground">
      {value > 0 ? "net buy" : value < 0 ? "net sell" : "balanced"}
    </span>
  )
}
