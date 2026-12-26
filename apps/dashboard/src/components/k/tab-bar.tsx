import { TabsList, TabsTab } from "@ui-sdk/react/tabs"
import { cn } from "@workspace/ui/lib/utils"
import type { KeyboardEvent, ReactNode } from "react"

import { kFocus } from "@/components/k/styles"

/**
 * A ui-sdk `Tabs`' tab list in the segmented look: a sidebar-toned track
 * whose shown tab fills Raised. `onPick` hears each tab clicked or moved to
 * by key, the shown one too. A page that keeps its tab in the URL takes it
 * in place of `onValueChange`, which drops a pick of the tab still shown: a
 * quick switch back, made before the last pick lands.
 */
export function KTabBar<T extends string>({
  label,
  tabs,
  onPick,
  className,
}: {
  label: string
  tabs: ReadonlyArray<{ value: T; label: ReactNode }>
  onPick: (tab: T) => void
  className?: string
}) {
  // ui-sdk's own key handler, on the list inside, has moved the focus by now.
  const onKeyDown = ({ target, currentTarget }: KeyboardEvent) => {
    const focused = document.activeElement
    if (focused === target) return
    const moved = [...currentTarget.querySelectorAll('[role="tab"]')].findIndex(
      (tab) => tab === focused
    )
    if (moved !== -1) onPick(tabs[moved]!.value)
  }
  return (
    <div role="presentation" className="contents" onKeyDown={onKeyDown}>
      <TabsList
        aria-label={label}
        className={cn(
          "flex gap-0.5 overflow-x-auto rounded-md border border-border bg-sidebar p-0.5 text-[13px]",
          className
        )}
      >
        {tabs.map((tab) => (
          // ui-sdk marks the selected tab `data-selected=""`, which the
          // project's `data-selected:` variant (`="true"`) misses.
          <TabsTab
            key={tab.value}
            value={tab.value}
            onClick={() => onPick(tab.value)}
            className={cn(
              "data-[selected]:bg-elevated m-0 block h-auto min-w-0 flex-auto cursor-pointer truncate rounded-sm border-0 px-2 py-1 text-center text-[13px] font-normal whitespace-nowrap text-muted-foreground hover:text-foreground data-[selected]:text-foreground",
              kFocus,
              "focus-visible:-outline-offset-2"
            )}
          >
            {tab.label}
          </TabsTab>
        ))}
      </TabsList>
    </div>
  )
}
