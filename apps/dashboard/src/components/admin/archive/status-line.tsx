// An archive admin page's status: its state, why, and its action when it has
// one. The archive words its own why.
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import type { ArchiveStatus } from "@/server/shareholding/archive-status"

const STATE = {
  "nothing-archived": {
    label: "Nothing archived",
    className: "text-muted-foreground",
  },
  "needs-attention": { label: "Needs attention", className: "text-warning" },
  waiting: { label: "Waiting", className: "text-info" },
  current: { label: "Current", className: "text-up" },
} as const satisfies Record<
  ArchiveStatus["state"],
  { label: string; className: string }
>

export function StatusLine({
  state,
  action,
  children,
}: {
  state: ArchiveStatus["state"]
  action?: ReactNode
  // Why.
  children: ReactNode
}) {
  const { label, className } = STATE[state]
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1">
        <p
          className={cn(
            "inline-flex items-center gap-2.5 text-xl leading-7 font-semibold",
            className
          )}
        >
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full bg-current"
          />
          {label}
        </p>
        <p className="num text-secondary-text max-w-[80ch] text-pretty">
          {children}
        </p>
      </div>
      {action}
    </div>
  )
}
