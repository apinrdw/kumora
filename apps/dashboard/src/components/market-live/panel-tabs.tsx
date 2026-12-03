import { cn } from "@workspace/ui/lib/utils"

// A bar of tabs, one per panel in `panels`, `shown` selected. Each tab
// controls its panel's element, `${id}-${name}`.
export function PanelTabs<P extends string>({
  label,
  panels,
  shown,
  names,
  id,
  onPanel,
  className,
}: {
  label: string
  panels: ReadonlyArray<P>
  shown: P | undefined
  names: Record<P, string>
  id: string
  onPanel: (panel: P) => void
  className: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex gap-0.5 rounded-md border border-border bg-sidebar p-0.5 text-[13px]",
        className
      )}
    >
      {panels.map((name) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={name === shown}
          aria-controls={`${id}-${name}`}
          onClick={() => onPanel(name)}
          className={cn(
            "min-w-0 flex-1 truncate rounded-sm px-2 py-1",
            name === shown
              ? "bg-elevated text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {names[name]}
        </button>
      ))}
    </div>
  )
}
