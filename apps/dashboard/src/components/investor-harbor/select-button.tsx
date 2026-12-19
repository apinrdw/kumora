import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { kFocus } from "@/components/k/styles"

import { TAP } from "./phone"

// A side panel row's name, which selects its node on the map, its details
// taking the panel's place.
// Decision: a click on Investor Harbor selects a node, and a refocus is asked for
// (apps/dashboard/docs/adr/0169-a-click-on-investor-harbor-selects-a-node-and-a-refocus-is-asked-for.md)
export function SelectButton({
  node,
  onSelect,
  children,
  className,
  cut,
}: {
  node: string
  onSelect: (id: string) => void
  children: ReactNode
  className?: string
  // Whether its text may be cut off, as `pointing.ts` shows it whole.
  cut?: boolean
}) {
  return (
    <button
      type="button"
      data-cut={cut ? "" : undefined}
      onClick={() => onSelect(node)}
      className={cn(
        "cursor-pointer text-left hover:underline hover:underline-offset-3",
        kFocus,
        TAP,
        className
      )}
    >
      {children}
    </button>
  )
}
