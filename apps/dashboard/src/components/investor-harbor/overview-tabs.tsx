// The side panel's overview after its holder moves (spec apinrdw/kumora#893,
// "Side panel"): the focus's holdings, custodians, Off list and owners in
// tabs, which a wide screen shows side by side as columns (wide.ts).
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import type { FocusView } from "@/lib/investor-harbor"

export type Tab = "holders" | "custodians" | "off list" | "owners"

const TABS: ReadonlyArray<Tab> = ["holders", "custodians", "off list", "owners"]

// What each tab lists, how many, and what it says with none: none of the
// focus's own, whose pane says so itself.
const LISTS: Record<
  Tab,
  (focus: FocusView) => Effect.Effect<{
    readonly label: string
    readonly count: number
    readonly none: string | undefined
  }>
> = {
  holders: (focus) =>
    Effect.succeed({
      label: focus.kind === "holder" ? "Stocks" : "Holders",
      count:
        focus.kind === "custodian"
          ? focus.book.holders.length
          : focus.bands.reduce((sum, { holders }) => sum + holders.length, 0),
      none: undefined,
    }),
  custodians: ({ custodians }) =>
    Effect.succeed({
      label: "Custodians",
      count: custodians.length,
      none:
        custodians.length === 0
          ? "No custodian on the above-5% holders' securities accounts."
          : undefined,
    }),
  "off list": ({ offList, offListCut, kind }) =>
    Effect.succeed({
      label: "Off list",
      count: offList.length,
      none:
        offList.length === 0 && !offListCut
          ? `No earlier ${kind === "holder" ? "stock" : "holder"} has left the lists.`
          : undefined,
    }),
  owners: ({ owners, ownerNotes, reported, reportedCut }) =>
    Effect.sync(() => {
      const count = (owners?.owners.length ?? 0) + reported.length
      const listed =
        owners !== undefined ||
        ownerNotes.length > 0 ||
        reported.length > 0 ||
        reportedCut
      return {
        label: "Owners",
        count,
        none: listed
          ? undefined
          : "No register report by then names an ultimate beneficial owner.",
      }
    }),
}

const tabsOf = (focus: FocusView) =>
  Effect.forEach(TABS, (tab) =>
    Effect.map(LISTS[tab](focus), (list) => ({ tab, ...list }))
  )

const TAB_CLASS = cn(
  "text-secondary-text -mb-px flex shrink-0 cursor-pointer gap-1.5 border-b-2 border-transparent px-2.5 py-2 text-[13px] font-medium whitespace-nowrap hover:text-foreground data-selected:border-primary data-selected:text-foreground",
  kFocus
)

function None({ text }: { text: string }) {
  return (
    <p className="rounded-md border border-dashed border-border px-3.5 py-3 text-[13px] text-muted-foreground">
      {text}
    </p>
  )
}

export function OverviewTabs({
  focus,
  panes,
  tab,
  onTab,
  wide,
}: {
  focus: FocusView
  panes: Record<Tab, ReactNode>
  tab: Tab
  onTab: (tab: Tab) => void
  // Whether the screen is wide enough for columns.
  wide: boolean
}) {
  const tabs = Effect.runSync(tabsOf(focus))
  if (wide) {
    const [own, ...rest] = tabs
    return (
      <>
        <div className="flex min-w-0 flex-col gap-5">
          {own && panes[own.tab]}
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          {rest.map(({ tab: value, label, none }) => (
            <div key={value} className="flex min-w-0 flex-col gap-2">
              {panes[value]}
              {none !== undefined && (
                <>
                  <h3 className="text-[15px] font-semibold">{label}</h3>
                  <None text={none} />
                </>
              )}
            </div>
          ))}
        </div>
      </>
    )
  }
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        const picked = TABS.find((each) => each === next)
        if (picked !== undefined) onTab(picked)
      }}
      className="flex min-w-0 flex-col gap-3"
    >
      <TabsList
        aria-label="Overview"
        className="flex gap-0.5 overflow-x-auto border-b border-border"
      >
        {tabs.map(({ tab: value, label, count }) => (
          <TabsTab key={value} value={value} className={TAB_CLASS}>
            {label}
            <span className="num text-muted-foreground">{count}</span>
          </TabsTab>
        ))}
      </TabsList>
      {tabs.map(({ tab: value, none }) => (
        <TabsPanel
          key={value}
          value={value}
          keepMounted
          className={cn("flex min-w-0 flex-col gap-4", kFocus)}
        >
          {panes[value]}
          {none !== undefined && <None text={none} />}
        </TabsPanel>
      ))}
    </Tabs>
  )
}
