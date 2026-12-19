import { Card } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { kCard } from "@/components/k/styles"
import type { Part } from "@/lib/market-summary"

// What a part says while its figures don't exist: the parts that read the
// day's broker totals build after the close, and a day that never builds
// has none.
const WAITING = {
  building: "Building after the close",
  unavailable: "Not available for this day",
} as const

/**
 * One part of Market Summary: a card headed by its name, showing `children`
 * with the part's figures once they exist, else what it waits on. `wide`
 * spans two columns of the page's grid from where it has two.
 */
export function SummarySection<A>({
  id,
  title,
  note,
  part,
  wide = false,
  children,
}: {
  id: string
  title: string
  /** A line beside the title: what the figures count. */
  note?: ReactNode
  part: Part<A>
  wide?: boolean
  children: (value: A) => ReactNode
}) {
  const heading = `summary-${id}`
  return (
    <section
      aria-labelledby={heading}
      className={cn("min-w-0", wide && "min-[48rem]:col-span-2")}
    >
      <Card className={cn(kCard, "h-full gap-3")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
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
          <p className="text-[13px] text-muted-foreground">
            {WAITING[part.state]}
          </p>
        )}
      </Card>
    </section>
  )
}
