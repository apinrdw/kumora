import { TabsList, TabsTab } from "@ui-sdk/react/tabs"
import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { kFocus } from "@/components/k/styles"

/**
 * A ui-sdk `Tabs`' tab list in the segmented look: a sidebar-toned track
 * whose shown tab fills Raised. `onPress` hears a pressed tab, the shown one
 * too, which ui-sdk doesn't report.
 */
export function KTabBar<T extends string>({
  label,
  tabs,
  onPress,
  className,
}: {
  label: string
  tabs: ReadonlyArray<{ value: T; label: ReactNode }>
  onPress?: (tab: T) => void
  className?: string
}) {
  return (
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
          onClick={onPress && (() => onPress(tab.value))}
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
  )
}
