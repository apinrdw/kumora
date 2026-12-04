// Market Ocean Bubbles' nodes (spec apinrdw/kumora#780, "Nodes"): what a keyboard or
// a screen reader reaches of the map, invisible over its canvas. The pointer
// goes through them, and the map names the links and places each (bubble-map.ts).
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
import { usePart } from "@ui-sdk/react/primitive"
import type { SectorName, StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { memo, useMemo } from "react"

import { sectorOf, SECTORS, type SectorLookup } from "@/lib/bubble-sectors"
import type { BubbleFigures } from "@/lib/bubbles"

import type { SectorLabel } from "./bubble-labels"
import { bubbleMap } from "./bubble-map"

// Each shown sector's bubbles, in the market's order of sectors and by code:
// an order the figures don't change, so a recompute moves no element.
const groupsOf = Effect.fnUntraced(function* (
  bubbles: ReadonlyArray<BubbleFigures>,
  sectors: SectorLookup
) {
  const groups = new Map<SectorName, Array<BubbleFigures>>(
    SECTORS.map((sector) => [sector, []])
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

// In SVG, as its name is then a text and its place a shape's points: the map
// writes both without a style to match.
const BubbleLink = memo(function BubbleLink({
  code,
  current,
  hrefOf,
}: {
  code: StockCode
  current: boolean
  hrefOf: (code: StockCode) => string
}) {
  const href = useMemo(() => hrefOf(code), [hrefOf, code])
  return usePart(
    bubbleMap,
    "node",
    { kind: "bubble", value: code },
    {
      href,
      "aria-current": current ? "true" : undefined,
      className: "outline-none",
      children: (
        <>
          <title>{code}</title>
          <polyline fill="none" />
        </>
      ),
    },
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
    {
      type: "button",
      "aria-label": sector,
      className: "absolute outline-none",
    },
    "button"
  )
})

export function BubbleNodes({
  bubbles,
  sectors,
  labels,
  selected,
  hrefOf,
}: {
  bubbles: ReadonlyArray<BubbleFigures>
  sectors: SectorLookup
  labels: ReadonlyMap<SectorName, SectorLabel>
  selected: StockCode | undefined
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
          aria-label={labels.get(sector)?.groupName ?? sector}
        >
          <LabelButton sector={sector} />
          <svg role="presentation" className="absolute inset-0 size-full">
            {group.map(({ code }) => (
              <BubbleLink
                key={code}
                code={code}
                current={code === selected}
                hrefOf={hrefOf}
              />
            ))}
          </svg>
        </div>
      ))}
    </div>
  )
}
