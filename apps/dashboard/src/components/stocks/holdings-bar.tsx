// The Holdings tab's bar, on screen above its panels and under the Shell
// header as the page scrolls: the Holdings month, stepped or picked, and the
// origin every monthly panel shows.
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react"
import { Effect } from "effect"

import { KIconButton } from "@/components/k/button"
import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSelect } from "@/components/k/select"
import type { Month, SplitOrigin } from "@/domain/holdings"
import { monthLabel } from "@/lib/stock-page-display"
import type { OriginShown } from "@/lib/stock-search"

const ORIGINS: ReadonlyArray<{ value: OriginShown; label: string }> = [
  { value: "all", label: "All" },
  { value: "local", label: "Local" },
  { value: "foreign", label: "Foreign" },
]

export function HoldingsBar({
  months,
  month,
  origin,
  onMonth,
  onOrigin,
}: {
  // Every month a monthly panel's report has the stock in, oldest first.
  months: ReadonlyArray<Month>
  month: Month
  origin: OriginShown
  onMonth: (month: Month) => void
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
      className="sticky top-[calc(var(--banner-h,0px)+var(--header-h))] z-10 -mx-1 flex flex-wrap items-end gap-x-5 gap-y-2 rounded-md border border-border bg-background/95 px-3 py-2 backdrop-blur"
    >
      {/* The select's label sits above it, as DESIGN.md's Select asks,
          and the steps line up with the select under it. */}
      <div className="flex items-end gap-2">
        <KIconButton
          icon={IconChevronLeft}
          label="Previous month"
          variant="secondary"
          size="sm"
          disabled={index <= 0}
          onClick={() => step(-1)}
        />
        <KSelect
          label="Holdings month"
          size="xs"
          value={month}
          options={months.map((each) => ({
            value: each,
            label: Effect.runSync(monthLabel(each)),
          }))}
          onValueChange={onMonth}
          triggerClassName="num w-32 font-semibold"
        />
        <KIconButton
          icon={IconChevronRight}
          label="Next month"
          variant="secondary"
          size="sm"
          disabled={index === months.length - 1}
          onClick={() => step(1)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <span
          aria-hidden
          className="text-secondary-text text-xs leading-[18px] font-[450]"
        >
          Origin
        </span>
        <div className="text-[13px]">
          <KSegmentedControl
            label="Origin"
            options={ORIGINS}
            value={origin}
            onPick={(value) => onOrigin(value === "all" ? undefined : value)}
          />
        </div>
      </div>
    </div>
  )
}
