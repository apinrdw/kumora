// The Broker inventory chart's frame, `plot | summary` (spec
// apinrdw/kumora#938, "Docked summary"): the Broker summary docks on the
// plot's right edge as a panel, open from 1100px of the tab's width and
// collapsed below it to a "Broker summary" tab that opens it. Open beside
// the plot, it narrows the plot; opened below 1100px, it lies over the
// plot's right side instead, which has no width to give.
import { IconLayoutSidebarRightCollapse } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"

import { kFocus } from "@/components/k/styles"

// Until the member opens or collapses it, the tab's width decides, in CSS,
// so the server render and the first paint already agree.
type Dock = "open" | "collapsed" | undefined

// The panel at each width: over the plot below 1100px, beside it from
// there, and 900px wide from 2600px.
const PANEL = {
  base: "absolute inset-y-0 right-0 z-20 w-[min(100%,34rem)] border-l border-border bg-card shadow-[-12px_0_24px_-12px_rgb(0_0_0/0.5)] @min-[68.75rem]/inventory:relative @min-[68.75rem]/inventory:z-auto @min-[68.75rem]/inventory:w-[32rem] @min-[68.75rem]/inventory:shrink-0 @min-[68.75rem]/inventory:shadow-none @min-[162.5rem]/inventory:w-[56.25rem]",
  open: "block",
  collapsed: "hidden",
  auto: "hidden @min-[68.75rem]/inventory:block",
}

const TAB = {
  open: "hidden",
  collapsed: "flex",
  auto: "flex @min-[68.75rem]/inventory:hidden",
}

export function BrokerSummaryDock({
  plot,
  summary,
}: {
  plot: ReactNode
  // The Broker summary, given the button that collapses its panel for its
  // heading row.
  summary: (collapse: ReactNode) => ReactNode
}) {
  const [dock, setDock] = useState<Dock>()
  const panel = useId()
  const tab = useRef<HTMLButtonElement>(null)
  const collapse = useRef<HTMLButtonElement>(null)
  // The button that moved the panel hides with it: focus goes to the one
  // that moves it back.
  useEffect(() => {
    if (dock === "open") collapse.current?.focus({ preventScroll: true })
    if (dock === "collapsed") tab.current?.focus({ preventScroll: true })
  }, [dock])
  const state = dock ?? "auto"
  return (
    <div className="relative flex min-w-0">
      <div className="min-w-0 flex-1">{plot}</div>
      <button
        ref={tab}
        type="button"
        aria-expanded={false}
        aria-controls={panel}
        onClick={() => setDock("open")}
        className={cn(
          TAB[state],
          "hover:bg-elevated ml-1 w-7 shrink-0 items-center justify-center gap-1.5 rounded-sm border border-border py-3 text-[12px] font-medium text-muted-foreground hover:text-foreground",
          kFocus
        )}
      >
        <span className="[writing-mode:vertical-rl]">Broker summary</span>
      </button>
      <div id={panel} className={cn(PANEL.base, PANEL[state])}>
        {/* The panel is as tall as the plot; its table scrolls within. */}
        {/* The summary's wide columns follow this box's width. */}
        <div className="@container/dock absolute inset-0 flex flex-col p-2 pl-3 @min-[68.75rem]/inventory:p-0 @min-[68.75rem]/inventory:pl-3">
          {summary(
            <button
              ref={collapse}
              type="button"
              aria-label="Collapse Broker summary"
              aria-expanded
              aria-controls={panel}
              onClick={() => setDock("collapsed")}
              className={cn(
                "hover:bg-elevated grid size-6 place-items-center rounded-sm text-muted-foreground hover:text-foreground",
                kFocus
              )}
            >
              <IconLayoutSidebarRightCollapse
                aria-hidden
                stroke={1.75}
                className="size-4"
              />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
