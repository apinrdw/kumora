// The table an archive admin page's jobs share: one row per job, with its
// notes and its opened detail under it. Under the panel's `@4xl` width the
// rows become stacks, each cell after its column's label, so a phone never
// scrolls sideways.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useId } from "react"

import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import { dateTime, duration } from "@/lib/format"

import { RunStatus } from "./archive-card"

export interface ArchiveColumn {
  readonly label: string
  // Its width in the table; the one without takes what is left.
  readonly className?: string
}

/**
 * A panel of jobs, titled `title`. Its children are a `tbody` each
 * (`archiveRowGroup`), of ArchiveTableRows.
 */
export function ArchiveTable({
  title,
  description,
  columns,
  children,
}: {
  title: string
  description?: ReactNode
  columns: ReadonlyArray<ArchiveColumn>
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="bg-surface @container min-w-0 rounded-md border border-border"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3">
        <h2 id={id} className="text-[15px] leading-[22px] font-semibold">
          {title}
        </h2>
        {description && (
          <p className="text-secondary-text text-[13px]">{description}</p>
        )}
      </header>
      <table
        aria-labelledby={id}
        className="block w-full border-collapse text-[13px] leading-5 @4xl:table @4xl:table-fixed"
      >
        <thead className="hidden @4xl:table-header-group">
          <tr>
            {columns.map(({ label, className }) => (
              <th
                key={label}
                scope="col"
                className={cn(
                  "h-9 px-4 text-left text-xs font-[450] text-muted-foreground",
                  className
                )}
              >
                {label}
              </th>
            ))}
            <th scope="col" className="w-[9.5rem] px-4">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        {children}
      </table>
    </section>
  )
}

/** The classes of a job's `tbody`. */
export const archiveRowGroup =
  "block border-t border-border @4xl:table-row-group"

/** A job's row: its name, its cells, and its action. */
export function ArchiveTableRow({
  id,
  name,
  action,
  children,
}: {
  // The name cell's id, which names the job's `tbody`.
  id: string
  name: ReactNode
  action: ReactNode
  children: ReactNode
}) {
  return (
    <tr className="grid gap-y-2 px-4 py-3 @4xl:table-row">
      <th
        id={id}
        scope="row"
        className="min-w-0 text-left align-top font-normal @4xl:px-4 @4xl:py-3"
      >
        {name}
      </th>
      {children}
      <td className="flex justify-end align-top @4xl:table-cell @4xl:px-4 @4xl:py-2">
        {action}
      </td>
    </tr>
  )
}

/** A row's cell, after its column's `label` when the row is a stack. */
export function ArchiveTableCell({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <td className="flex items-baseline justify-between gap-4 text-right align-top @4xl:table-cell @4xl:px-4 @4xl:py-3 @4xl:text-left">
      <span className="shrink-0 text-muted-foreground @4xl:hidden">
        {label}
      </span>
      <div className="min-w-0 [overflow-wrap:anywhere]">{children}</div>
    </td>
  )
}

// A cell the width of the table, under a job's row.
export const archiveFullRow = "block @4xl:table-row"
export const archiveFullCell = "block px-4 pb-4 @4xl:table-cell"

/** What went wrong, under its job's row. */
export function ArchiveTableNotes({
  columns,
  children,
}: {
  // How many columns the table has, its action's included.
  columns: number
  children: ReactNode
}) {
  return (
    <tr className={archiveFullRow}>
      <td colSpan={columns} className={archiveFullCell}>
        <div className="flex flex-col gap-2">{children}</div>
      </td>
    </tr>
  )
}

/** A cell with nothing to show. */
export function Nothing({ children = "—" }: { children?: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>
}

/** A job's last run: its outcome and start, and how a running one stands. */
export function LastRunOutcome({
  lastRun,
  now,
}: {
  lastRun: RunView<RunBase> | undefined
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  if (lastRun === undefined) return <Nothing>Never</Nothing>
  const { result, workflowStatus } = lastRun
  return (
    <>
      <RunStatus outcome={result.outcome} />
      <p className="num text-xs leading-[18px] text-muted-foreground">
        {Effect.runSync(dateTime(result.startedAt))}
      </p>
      {result.outcome === "running" && (
        <p className="num text-xs leading-[18px] text-muted-foreground">
          Running for{" "}
          {Effect.runSync(
            duration(Date.parse(now) - Date.parse(result.startedAt))
          )}
          {workflowStatus !== null && `, Workflow ${workflowStatus}`}
        </p>
      )}
    </>
  )
}
