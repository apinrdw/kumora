// How an archive admin card lists what a run could not do.
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

/**
 * A list of notes, named `label`. `data` sets them in the data face,
 * for file names and months.
 */
export function NoteList({
  label,
  data = false,
  children,
}: {
  label: string
  data?: boolean
  children: ReactNode
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        "border-strong mt-2 flex flex-col border-l-2 pl-3",
        data ? "font-data text-xs leading-5" : "text-[13px] leading-5"
      )}
    >
      {children}
    </ul>
  )
}

/** A row of a `NoteList`. */
export function NoteItem({ children }: { children: ReactNode }) {
  return <li className="py-0.5 [overflow-wrap:anywhere]">{children}</li>
}
