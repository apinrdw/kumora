// The Holdings tab's bar, on screen above its panels as the page scrolls:
// the Holdings month, stepped or picked, and the origin every monthly panel
// shows.
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSelect } from "@/components/k/select"
import { kFocus } from "@/components/k/styles"
import type { SplitOrigin } from "@/domain/holdings"
import { monthLabel } from "@/lib/stock-page-display"
import type { OriginShown } from "@/lib/stock-search"

const ORIGINS: ReadonlyArray<{ value: OriginShown; label: string }> = [
  { value: "all", label: "All" },
  { value: "local", label: "Local" },
  { value: "foreign", label: "Foreign" },
]

const STEP = cn(
  "text-secondary-text hover:bg-elevated flex size-8 items-center justify-center rounded-sm border border-input disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent",
  kFocus
)

export function HoldingsBar({
  months,
  month,
  origin,
  onMonth,
  onOrigin,
}: {
  // Every month a monthly panel's report has the stock in, oldest first.
  months: ReadonlyArray<string>
  month: string
  origin: OriginShown
  onMonth: (month: string) => void
  onOrigin: (origin: SplitOrigin | undefined) => void
}) {
  const index = months.indexOf(month)
  const step = (by: number) => {
    const next = months[index + by]
    if (next !== undefined) onMonth(next)
  }
  return (
    <div
      role="group"
      aria-label="Holdings month and origin"
      className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border border-border bg-background/95 px-3 py-2 backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-xs text-muted-foreground">
          Holdings month
        </span>
        <button
          type="button"
          aria-label="Previous month"
          disabled={index <= 0}
          onClick={() => step(-1)}
          className={STEP}
        >
          <IconChevronLeft aria-hidden stroke={1.75} className="size-4" />
        </button>
        <KSelect
          label="Holdings month"
          hideLabel
          size="xs"
          value={month}
          options={months.map((each) => ({
            value: each,
            label: Effect.runSync(monthLabel(each)),
          }))}
          onValueChange={onMonth}
          triggerClassName="num w-32 font-semibold"
        />
        <button
          type="button"
          aria-label="Next month"
          disabled={index === months.length - 1}
          onClick={() => step(1)}
          className={STEP}
        >
          <IconChevronRight aria-hidden stroke={1.75} className="size-4" />
        </button>
      </div>
      <div className="flex items-center gap-2 text-[13px]">
        <span aria-hidden className="text-xs text-muted-foreground">
          Origin
        </span>
        <KSegmentedControl
          label="Origin"
          options={ORIGINS}
          value={origin}
          onPick={(value) => onOrigin(value === "all" ? undefined : value)}
        />
      </div>
    </div>
  )
}
