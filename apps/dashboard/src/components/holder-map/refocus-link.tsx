import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import type { Refocus } from "@/lib/holder-map-graph"
import { refocused } from "@/lib/holder-map-search"

// A link to the map refocused, keeping the day picked.
export function RefocusLink({
  to,
  children,
  className,
}: {
  to: Refocus
  children: ReactNode
  className?: string
}) {
  return (
    <Link
      to="/holder-map"
      search={(previous) => Effect.runSync(refocused(previous, to))}
      className={cn("hover:underline", kFocus, className)}
    >
      {children}
    </Link>
  )
}
