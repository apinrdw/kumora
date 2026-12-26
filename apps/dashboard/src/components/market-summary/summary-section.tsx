import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { kCard } from "@/components/k/styles"
import type { Part } from "@/lib/market-summary"

// What a part says while its figures don't exist: the parts that read the
// day's broker totals build after the close, and a day that never builds
// has none.
export const WAITING = {
  building: "Building after the close",
  unavailable: "Not available for this day",
} as const

/** The place figures will take, held at `className`'s height by what they wait on. */
export function HeldPlace({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <p
      className={cn(
        "flex items-center justify-center rounded-md border border-dashed border-border text-[13px] text-muted-foreground",
        className
      )}
    >
      {children}
    </p>
  )
}

/**
 * One panel of Market Summary: a card headed by its name, showing `children`
 * with the part's figures once they exist, else a list's height held by what
 * it waits on.
 */
export function SummarySection<A>({
  id,
  title,
  note,
  part,
  className,
  children,
}: {
  id: string
  title: string
  /** A line beside the title: what the figures count. */
  note?: ReactNode
  part: Part<A>
  className?: string
  children: (value: A) => ReactNode
}) {
  const heading = `summary-${id}`
  return (
    <section
      aria-labelledby={heading}
      className={cn(kCard, "flex min-h-0 min-w-0 flex-col gap-1", className)}
    >
      <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="text-[15px] font-semibold">
          {title}
        </h2>
        {note !== undefined && (
          <span className="text-[12px] text-muted-foreground">{note}</span>
        )}
      </div>
      {part.state === "ready" ? (
        children(part.value)
      ) : (
        <HeldPlace className="min-h-99 flex-1">{WAITING[part.state]}</HeldPlace>
      )}
    </section>
  )
}
