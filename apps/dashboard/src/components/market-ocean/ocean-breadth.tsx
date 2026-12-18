import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import type { StockCode } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { useState, type ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import { BreadthList, CodeSearch } from "@/components/market-ocean/breadth-list"
import type { Breadth, BreadthGroup } from "@/lib/market-strip"

const GROUPS: ReadonlyArray<{ group: BreadthGroup; name: string }> = [
  { group: "up", name: "Up" },
  { group: "down", name: "Down" },
  { group: "unchanged", name: "Unchanged" },
]

const TONE: Record<BreadthGroup, string> = {
  up: "text-up",
  down: "text-down",
  unchanged: "",
}

/**
 * Market Ocean's Breadth pane (spec apinrdw/kumora#1022, "Breadth tab"):
 * Up / Down / Unchanged sub-tabs, each with its count, over the picked
 * group's Breadth list, and one code search that narrows every group's list.
 * `breadth` is the header strip's, so the counts are the header's.
 */
export function OceanBreadth({
  breadth,
  selected,
  onSelect,
  freshness,
}: {
  breadth: Breadth
  selected: StockCode
  onSelect: (code: StockCode) => void
  freshness?: ReactNode
}) {
  const [search, setSearch] = useState("")
  return (
    <section
      aria-label="Breadth"
      className="flex min-h-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5"
    >
      <Tabs defaultValue="up" className="contents">
        <div className="flex flex-wrap items-center gap-2">
          <TabsList
            aria-label="Breadth groups"
            className="flex gap-0.5 rounded-md border border-border bg-sidebar p-0.5 text-[13px]"
          >
            {GROUPS.map(({ group, name }) => (
              <TabsTab
                key={group}
                value={group}
                className={cn(
                  "data-[selected]:bg-elevated m-0 block h-auto cursor-pointer rounded-sm border-0 px-2 py-1 text-[13px] font-normal whitespace-nowrap text-muted-foreground hover:text-foreground data-[selected]:text-foreground",
                  kFocus,
                  "focus-visible:-outline-offset-2"
                )}
              >
                {name}{" "}
                <span className={cn("num", TONE[group])}>
                  {breadth[group].length}
                </span>
              </TabsTab>
            ))}
          </TabsList>
          <CodeSearch value={search} onChange={setSearch} />
          <div className="ml-auto">{freshness}</div>
        </div>
        {GROUPS.map(({ group }) => (
          <TabsPanel
            key={group}
            value={group}
            className="flex min-h-0 flex-1 flex-col p-0"
          >
            <BreadthList
              group={group}
              rows={breadth[group]}
              selected={selected}
              onSelect={onSelect}
              search={search}
            />
          </TabsPanel>
        ))}
      </Tabs>
    </section>
  )
}
