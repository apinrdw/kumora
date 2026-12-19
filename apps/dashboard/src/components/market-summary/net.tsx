import { Effect } from "effect"

import { compactIdr, directionTone } from "@/lib/format"

/** A net is a balance: its sign and colour, no triangle (dashboard ADR 0168). */
export function Net({ value }: { value: number }) {
  return (
    <span className={Effect.runSync(directionTone(value))}>
      {Effect.runSync(compactIdr(value))}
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
