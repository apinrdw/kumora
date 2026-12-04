// How the Disclosures page draws a disclosure day's state: each state's mark
// differs in shape as well as color, so none rests on color alone.
import { cn } from "@workspace/ui/lib/utils"

import type { DisclosureCoverageState } from "@/server/disclosures/coverage"

// `className` is its mark's and `cell` the ground of a month marked by it.
// The marks are a filled square, a ring, half a square, a diamond and an empty
// dashed square.
export const DAY_STATE = {
  complete: {
    label: "Complete",
    className: "rounded-[2px] border-up bg-up/50",
    cell: "border-up/40 bg-up/10",
  },
  recent: {
    label: "Recent",
    className: "rounded-full border-2 border-info",
    cell: "border-info/40 bg-info/10",
  },
  incomplete: {
    label: "Incomplete",
    className:
      "rounded-[2px] border-warning bg-[linear-gradient(135deg,transparent_50%,var(--semantic-warning)_50%)]",
    cell: "border-warning/40 bg-warning/10",
  },
  stuck: {
    label: "Stuck",
    className: "scale-90 rotate-45 rounded-none border-down bg-down",
    cell: "border-down/50 bg-down/15",
  },
  "not-listed": {
    label: "Not yet listed",
    className: "rounded-[2px] border-dashed border-muted-foreground/60",
    cell: "border-dashed border-border bg-transparent",
  },
} as const satisfies Record<
  DisclosureCoverageState,
  { readonly label: string; readonly className: string; readonly cell: string }
>

/** A day's or a month's mark, sized by `className`. */
export function DayMark({
  state,
  className,
}: {
  state: DisclosureCoverageState
  className?: string
}) {
  return (
    <span
      aria-hidden
      data-state={state}
      // A forced palette would draw every mark alike.
      className={cn(
        "block border forced-color-adjust-none",
        DAY_STATE[state].className,
        className
      )}
    />
  )
}

export function DayLegend() {
  return (
    <ul
      aria-label="Legend"
      className="text-secondary-text flex flex-wrap gap-x-4 gap-y-1.5 text-xs leading-5"
    >
      {Object.values(DAY_STATE).map(({ label, className }) => (
        <li key={label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "block size-3 border forced-color-adjust-none",
              className
            )}
          />
          {label}
        </li>
      ))}
    </ul>
  )
}
