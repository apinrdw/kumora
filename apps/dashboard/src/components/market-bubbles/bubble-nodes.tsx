// Market Bubbles' nodes (spec apinrdw/kumora#780, "Nodes"): what a keyboard or
// a screen reader reaches of the map, invisible over its canvas. The pointer
// goes through them, and the map places them (bubble-map.ts).
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
import { usePart } from "@ui-sdk/react/primitive"
import {
  IDX_SECTORS,
  UNCLASSIFIED,
  type SectorName,
  type StockCode,
} from "@workspace/relay"
import { Effect } from "effect"
import { memo, useMemo } from "react"

import { sectorOf, type SectorLookup } from "@/lib/bubble-sectors"
import type { BubbleFigures, BubbleView } from "@/lib/bubbles"

import type { SectorLabel } from "./bubble-labels"
import { bubbleMap } from "./bubble-map"
import { bubbleName } from "./bubble-tip"

const NODE = "absolute outline-none"

// Each shown sector's bubbles, in the market's order of sectors and by code:
// an order the figures don't change, so a recompute moves no element.
const groupsOf = Effect.fnUntraced(function* (
  bubbles: ReadonlyArray<BubbleFigures>,
  sectors: SectorLookup
) {
  const groups = new Map<SectorName, Array<BubbleFigures>>(
    [...IDX_SECTORS, UNCLASSIFIED].map((sector) => [sector, []])
  )
  for (const bubble of bubbles)
    groups.get(yield* sectorOf(sectors, bubble.code))?.push(bubble)
  return [...groups]
    .filter(([, group]) => group.length > 0)
    .map(
      ([sector, group]) =>
        [sector, [...group].sort((a, b) => (a.code < b.code ? -1 : 1))] as const
    )
})

const BubbleLink = memo(function BubbleLink({
  code,
  name,
  hrefOf,
}: {
  code: StockCode
  name: string
  hrefOf: (code: StockCode) => string
}) {
  const href = useMemo(() => hrefOf(code), [hrefOf, code])
  return usePart(
    bubbleMap,
    "node",
    { kind: "bubble", value: code },
    { href, "aria-label": name, className: NODE },
    "a"
  )
})

const LabelButton = memo(function LabelButton({
  sector,
}: {
  sector: SectorName
}) {
  return usePart(
    bubbleMap,
    "node",
    { kind: "label", value: sector },
    { type: "button", "aria-label": sector, className: NODE },
    "button"
  )
})

export function BubbleNodes({
  bubbles,
  sectors,
  labels,
  view,
  hrefOf,
}: {
  bubbles: ReadonlyArray<BubbleFigures>
  sectors: SectorLookup
  labels: ReadonlyMap<SectorName, SectorLabel>
  view: BubbleView
  hrefOf: (code: StockCode) => string
}) {
  const groups = useMemo(
    () => Effect.runSync(groupsOf(bubbles, sectors)),
    [bubbles, sectors]
  )
  return (
    <div className="pointer-events-none absolute inset-0 contain-strict">
      {groups.map(([sector, group]) => (
        <div
          key={sector}
          role="group"
          aria-label={`${sector}, ${labels.get(sector)?.figures.replace(" · ", ", ")}`}
        >
          <LabelButton sector={sector} />
          {group.map((figures) => (
            <BubbleLink
              key={figures.code}
              code={figures.code}
              name={Effect.runSync(bubbleName(figures, view))}
              hrefOf={hrefOf}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
