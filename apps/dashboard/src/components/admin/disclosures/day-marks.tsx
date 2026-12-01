// How the Disclosures page draws a disclosure day's state: each state's mark
// differs in shape as well as color, down to a month's 8px marks, so none
// rests on color alone.
import { cn } from "@workspace/ui/lib/utils"
import type { CSSProperties } from "react"

import type { DisclosureCoverageState } from "@/server/disclosures/coverage"

// A filled square, a ring, half a square and an empty dashed square.
export const DAY_STATE = {
  complete: {
    label: "Complete",
    className: "rounded-[2px] border-up bg-up/50",
  },
  recent: {
    label: "Recent",
    className: "rounded-full border-2 border-info",
  },
  incomplete: {
    label: "Incomplete",
    className:
      "rounded-[2px] border-warning bg-[linear-gradient(135deg,transparent_50%,var(--semantic-warning)_50%)]",
  },
  "not-listed": {
    label: "Not yet listed",
    className: "rounded-[2px] border-dashed border-muted-foreground/60",
  },
} as const satisfies Record<
  DisclosureCoverageState,
  { readonly label: string; readonly className: string }
>

/** A day's mark, sized by `className`. */
export function DayMark({
  state,
  className,
  style,
}: {
  state: DisclosureCoverageState
  className?: string
  style?: CSSProperties
}) {
  return (
    <span
      aria-hidden
      data-state={state}
      style={style}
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
