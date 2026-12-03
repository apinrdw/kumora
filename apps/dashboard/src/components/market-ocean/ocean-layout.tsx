import { cn } from "@workspace/ui/lib/utils"
import type { ReactNode } from "react"

import { useFillViewport } from "@/components/market-live/use-fill-viewport"

// Market Ocean's panes, each a named grid area.
type Area =
  | "strip"
  | "wbooks"
  | "book"
  | "sweeps"
  | "charts"
  | "flow"
  | "map"
  | "sonar"

// Literal class names, so Tailwind finds each one.
const AREA: Record<Area, string> = {
  strip: "[grid-area:strip]",
  wbooks: "[grid-area:wbooks]",
  book: "[grid-area:book]",
  sweeps: "[grid-area:sweeps]",
  charts: "[grid-area:charts]",
  flow: "[grid-area:flow]",
  map: "[grid-area:map]",
  sonar: "[grid-area:sonar]",
}

const ORDER: ReadonlyArray<Area> = [
  "strip",
  "charts",
  "book",
  "sweeps",
  "flow",
  "wbooks",
  "map",
  "sonar",
]

/**
 * Market Ocean's layout (spec apinrdw/kumora#908, "Layout"; layout D of its
 * prototype). From 2560 px, five columns under the strip: the watchlist
 * books; the selected code's book over its sweep log; the charts; All codes
 * and the tape; the map over the Sonar; at least as tall as the window below
 * them. Narrower, for now, the panes stack in one column, the charts first.
 * An area stacks what it is given in a column.
 */
export function OceanLayout({ panes }: { panes: Record<Area, ReactNode> }) {
  const layout = useFillViewport<HTMLDivElement>()
  return (
    <div
      ref={layout}
      data-layout="market-ocean"
      className={cn(
        "grid gap-2.5 [grid-template-areas:'strip'_'charts'_'book'_'sweeps'_'flow'_'wbooks'_'map'_'sonar']",
        // 2560 px, in rem: a px breakpoint sorts after the rem ones.
        "min-[160rem]:min-h-(--fill) min-[160rem]:grid-cols-[minmax(0,6.6fr)_minmax(0,1.95fr)_minmax(0,5.5fr)_minmax(0,1.95fr)_minmax(0,4fr)] min-[160rem]:grid-rows-[auto_minmax(0,.36fr)_minmax(0,.64fr)] min-[160rem]:[grid-template-areas:'strip_strip_strip_strip_strip'_'wbooks_book_charts_flow_map'_'wbooks_sweeps_charts_flow_sonar']"
      )}
    >
      {ORDER.map((area) => (
        <div
          key={area}
          data-area={area}
          className={cn("flex min-h-0 min-w-0 flex-col gap-2.5", AREA[area])}
        >
          {panes[area]}
        </div>
      ))}
    </div>
  )
}
