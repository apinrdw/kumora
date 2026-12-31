// What an archive admin page lists as needing an admin: one item per problem,
// with what happened, what follows, its URLs, files or error, and its action
// when one helps. The archive words its own items.
import { IconAlertOctagon, IconAlertTriangle } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { type ReactNode, useId, useState } from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import { KButton } from "@/components/k/button"

import { NoteList } from "./notes"
import { QUIET } from "./row-action"

/** The page's problems, an AttentionItem each. */
/** What follows a parse run's parse failures: a rejected report waits. */
// Decision: a rejected report waits for a new version or an admin's run
// (apps/dashboard/docs/adr/0165-a-rejected-report-waits-for-a-new-version.md)
export const REJECTED_WAITS =
  "A report the parser rejected waits for Parse now, or for a new version of it or of the parser; the next run retries the rest."

export function AttentionList({ children }: { children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="bg-surface min-w-0 rounded-md border border-border text-sm"
    >
      <h2 id={id} className="sr-only">
        Needs attention
      </h2>
      <ul className="divide-y divide-border">{children}</ul>
    </section>
  )
}

/** One problem: a warning, or with `failed` a failure. Not an alert: a refresh
 * that lists one announces its run's end (run-ends.tsx). */
export function AttentionItem({
  failed = false,
  title,
  meta,
  action,
  children,
}: {
  failed?: boolean
  // What happened.
  title: ReactNode
  // When, and what follows.
  meta: ReactNode
  action?: ReactNode
  // Its URLs, files or error, when it has any.
  children?: ReactNode
}) {
  const Icon = failed ? IconAlertOctagon : IconAlertTriangle
  return (
    <li className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-3 px-4 py-3 sm:grid-cols-[1rem_minmax(0,1fr)_auto]">
      <Icon
        aria-hidden
        stroke={1.75}
        className={cn("mt-[3px] size-4", failed ? "text-down" : "text-warning")}
      />
      <div className="min-w-0">
        <h3 className="text-sm leading-[22px] font-semibold">{title}</h3>
        <p className="num text-secondary-text text-[13px] leading-5">{meta}</p>
        {children}
      </div>
      {action !== undefined && (
        <div className="col-start-2 justify-self-start sm:col-start-3 sm:justify-self-end">
          {action}
        </div>
      )}
    </li>
  )
}

/** An item's error, in the data face. */
export function AttentionError({ children }: { children: string }) {
  return (
    <p className="font-data border-strong mt-2 border-l-2 pl-3 text-xs leading-5 [overflow-wrap:anywhere]">
      {children}
    </p>
  )
}

// The rows of an item's list before "Show all".
const ROWS_SHOWN = 5

/**
 * An item's list named `label`, each row as `children` renders it, a
 * NoteItem. A long one folds to its first rows. `data` sets them in the data
 * face.
 */
export function AttentionRows<Row>({
  label,
  rows,
  data = false,
  children,
}: {
  label: string
  rows: ReadonlyArray<Row>
  data?: boolean
  children: (row: Row) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const folds = rows.length > ROWS_SHOWN
  return (
    <>
      <NoteList label={label} data={data}>
        {/* Decision: a page renders a list of stored rows through BoundedRows
            (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
        <BoundedRows rows={open ? rows : rows.slice(0, ROWS_SHOWN)}>
          {children}
        </BoundedRows>
      </NoteList>
      {folds && (
        <KButton
          variant="ghost"
          size="sm"
          className={cn("mt-1", QUIET)}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? `Show the first ${ROWS_SHOWN}` : `Show all ${rows.length}`}
        </KButton>
      )}
    </>
  )
}
