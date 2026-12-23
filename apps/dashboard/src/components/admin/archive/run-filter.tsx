// The filter over an archive page's runs.
import { useHydrated } from "@tanstack/react-router"
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle"
import { cn } from "@workspace/ui/lib/utils"

import { kFocus } from "@/components/k/styles"

/** `options`, of which `filter` is picked, disabled until hydrated. */
export function RunFilter<Filter extends string>({
  label = "Filter runs",
  options,
  filter,
  onFilter,
}: {
  label?: string
  options: ReadonlyArray<{ readonly value: Filter; readonly label: string }>
  filter: Filter
  onFilter: (filter: Filter) => void
}) {
  const hydrated = useHydrated()
  return (
    <ToggleGroup
      aria-label={label}
      deselectable={false}
      disabled={!hydrated}
      value={[filter]}
      onValueChange={([picked]) => {
        const option = options.find(({ value }) => value === picked)
        if (option !== undefined) onFilter(option.value)
      }}
      className="border-strong inline-flex max-w-full overflow-hidden rounded-sm border p-0"
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className={cn(
            "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-8 cursor-pointer rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium not-first:border-l data-pressed:text-foreground",
            kFocus,
            // Inside the toggle, since the row clips what reaches past it.
            "focus-visible:-outline-offset-2"
          )}
        >
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}
