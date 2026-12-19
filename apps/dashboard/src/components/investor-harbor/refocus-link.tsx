import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import type { Refocus } from "@/lib/investor-harbor-graph"
import { refocused } from "@/lib/investor-harbor-search"

import { TAP } from "./phone"

// A link to the map refocused, keeping the day picked.
export function RefocusLink({
  to,
  children,
  className,
  cut,
  points,
}: {
  to: Refocus
  children: ReactNode
  className?: string
  // Whether its text may be cut off, as `pointing.ts` shows it whole.
  cut?: boolean
  // The map's node it is of, where its row is another's.
  points?: string
}) {
  return (
    <Link
      to="/investor-harbor"
      search={(previous) => Effect.runSync(refocused(previous, to))}
      data-cut={cut ? "" : undefined}
      data-points={points}
      className={cn(kFocus, TAP, className)}
    >
      {children}
    </Link>
  )
}
