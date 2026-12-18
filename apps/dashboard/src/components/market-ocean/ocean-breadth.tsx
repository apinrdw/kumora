import { Tabs, TabsPanel } from "@ui-sdk/react/tabs"
import type { StockCode } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { Schema } from "effect"
import { useState, type ReactNode } from "react"

import { KTabBar } from "@/components/k/tab-bar"
import { BreadthList, CodeSearch } from "@/components/market-ocean/breadth-list"
import { BREADTH_GROUPS, BreadthGroup, type Breadth } from "@/lib/market-strip"

const isGroup = Schema.is(BreadthGroup)

/**
 * Market Ocean's Breadth pane (spec apinrdw/kumora#1022, "Breadth tab"):
 * Up / Down / Unchanged sub-tabs, each with its count, over the `group`'s
 * Breadth list, and one code search that narrows every group's list.
 * `breadth` is the header strip's, so the counts are the header's. The page
 * keeps `group` in its URL; `onGroup` hears the one picked.
 */
export function OceanBreadth({
  breadth,
  selected,
  onSelect,
  group,
  onGroup,
  freshness,
}: {
  breadth: Breadth
  selected: StockCode
  onSelect: (code: StockCode) => void
  group: BreadthGroup
  onGroup: (group: BreadthGroup) => void
  freshness?: ReactNode
}) {
  const [search, setSearch] = useState("")
  return (
    <section
      aria-label="Breadth"
      className="flex min-h-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5"
    >
      <Tabs
        value={group}
        onValueChange={(value) => {
          if (isGroup(value)) onGroup(value)
        }}
        className="contents"
      >
        <div className="flex flex-wrap items-center gap-2">
          <KTabBar
            label="Breadth groups"
            tabs={BreadthGroup.literals.map((value) => {
              const { name, tone } = BREADTH_GROUPS[value]
              return {
                value,
                label: (
                  <>
                    {name}{" "}
                    <span className={cn("num", tone)}>
                      {breadth[value].length}
                    </span>
                  </>
                ),
              }
            })}
          />
          <CodeSearch value={search} onChange={setSearch} />
          <div className="ml-auto">{freshness}</div>
        </div>
        {BreadthGroup.literals.map((value) => (
          <TabsPanel
            key={value}
            value={value}
            className="flex min-h-0 flex-1 flex-col p-0"
          >
            <BreadthList
              group={value}
              rows={breadth[value]}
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
