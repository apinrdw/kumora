import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { cn } from "@workspace/ui/lib/utils"

// A row of options, one of them picked. Its arrow keys pick as they move.
export function KSegmentedControl<T extends string | number>({
  label,
  options,
  value,
  onPick,
  disabled = false,
  dense = false,
}: {
  label: string
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onPick: (value: T) => void
  // Such as until the page hydrates, where a pick would be lost.
  disabled?: boolean
  // As low as a chart's title row.
  dense?: boolean
}) {
  return (
    <SegmentedControl
      aria-label={label}
      value={String(value)}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = options.find((option) => String(option.value) === next)
        if (picked) onPick(picked.value)
      }}
      className="flex gap-0 overflow-hidden rounded-md border-border bg-transparent p-0"
    >
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={String(option.value)}
          className={cn(
            dense ? "px-1.5 py-px" : "px-2.5 py-1.5",
            "h-auto flex-initial rounded-none border-border [font-size:inherit] font-semibold whitespace-normal not-first:border-l",
            "data-unchecked:bg-surface data-unchecked:text-secondary-text data-unchecked:hover:bg-elevated",
            "data-checked:bg-primary data-checked:text-primary-foreground",
            // Inside the item, since the row clips what reaches past it.
            "focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-current"
          )}
        >
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}
