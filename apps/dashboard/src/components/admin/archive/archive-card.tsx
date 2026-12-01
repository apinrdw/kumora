// What an archive admin page's cards share: the card frame, and how a run's
// outcome reads.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useId, type ReactNode } from "react"

import { duration } from "@/lib/format"
import type { RunBase, RunOutcome } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"

// A run's outcome is a dot and a word, not a KBadge: the badge's
// tones carry the market's up and down arrows, which read as a price move
// beside a run.
const OUTCOME = {
  running: { label: "Running", className: "text-info" },
  complete: { label: "Complete", className: "text-up" },
  partial: { label: "Partial", className: "text-warning" },
  failed: { label: "Failed", className: "text-down" },
} as const satisfies Record<RunOutcome, { label: string; className: string }>

/** An outcome as a dot and a word. */
export function StatusMark({
  label,
  className,
  pulse = false,
}: {
  label: string
  className: string
  pulse?: boolean
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] leading-5 font-semibold",
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full bg-current",
          pulse && "motion-safe:animate-pulse"
        )}
      />
      {label}
    </span>
  )
}

export function RunStatus({ outcome }: { outcome: RunOutcome }) {
  return <StatusMark {...OUTCOME[outcome]} pulse={outcome === "running"} />
}

/** How long a running run has run, and its Workflow's status. */
export function RunningFor({
  run: { result, workflowStatus },
  now,
}: {
  run: RunView<RunBase>
  // When the page read the run, an ISO instant.
  now: string
}) {
  return (
    <>
      Running for{" "}
      {Effect.runSync(duration(Date.parse(now) - Date.parse(result.startedAt)))}
      {workflowStatus !== null && `, Workflow ${workflowStatus}`}
    </>
  )
}

/**
 * A panel: its title and `aside` on a header row ruled off from the body,
 * which holds `children`.
 */
export function ArchiveCard({
  title,
  aside,
  children,
}: {
  title: ReactNode
  aside: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="bg-surface flex min-w-0 flex-col rounded-md border border-border text-sm text-foreground"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border px-5 py-4">
        <h2
          id={id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xl leading-7 font-semibold tracking-[-0.01em] text-balance"
        >
          {title}
        </h2>
        {aside}
      </header>
      <div className="flex flex-col gap-5 px-5 pt-5 pb-6">{children}</div>
    </section>
  )
}
