import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { createTooltipController } from "@ui-sdk/react/tooltip"
import type { SectorName, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useLayoutEffect, useMemo, useState } from "react"

import { sectorOf, type SectorLookup } from "@/lib/bubble-sectors"
import { bubbleTone, type BubbleFigures, type BubbleView } from "@/lib/bubbles"

import { bubbleLabels, sectorLabels } from "./bubble-labels"
import { bubbleMap } from "./bubble-map"
import { BubbleNodes } from "./bubble-nodes"
import type { BubbleTarget } from "./bubble-physics"
import { BubbleTooltip } from "./bubble-tip"

const NO_NAMES: ReadonlyMap<StockCode, string> = new Map()
const NO_SECTORS: SectorLookup = new Map()

// Every bubble of `bubbles` on one canvas, sized by `view`'s size metric and
// toned by its colour metric, easing between the figures each recompute
// brings, one cluster per sector of `sectors`, each labelled. A code that
// leaves shrinks out and one that joins grows in. Hovering, tapping or
// focusing a bubble grows it and shows its figures; dragging one shoves its
// neighbours aside. A bubble is a link to `hrefOf` its code, which a click
// hands to `onPick`, and a click on a sector label hands its sector to
// `onPickSector`, unless `view` shows it alone. A `search` rings the codes that
// contain it and dims the rest, without moving any.
export function BubbleCanvas({
  bubbles,
  view,
  names = NO_NAMES,
  sectors = NO_SECTORS,
  search = "",
  hrefOf,
  onPick,
  onPickSector,
  className,
}: {
  bubbles: ReadonlyArray<BubbleFigures>
  view: BubbleView
  names?: ReadonlyMap<StockCode, string>
  sectors?: SectorLookup
  search?: string
  hrefOf: (code: StockCode) => string
  onPick: (code: StockCode) => void
  onPickSector: (sector: SectorName) => void
  className?: string
}) {
  const [tooltip] = useState(() => createTooltipController<BubbleFigures>())
  const map = usePrimitive(bubbleMap, {
    query: search.trim().toUpperCase(),
    tooltip,
    onPick,
    onPickSector: (sector) => {
      if (sector !== view.sector) onPickSector(sector)
    },
  })
  const picture = useMemo(
    () => ({
      targets: Effect.runSync(targetsOf(bubbles, sectors, view)),
      labels: Effect.runSync(sectorLabels(bubbles, sectors, view)),
    }),
    [bubbles, sectors, view]
  )
  useLayoutEffect(() => map.api.draw(picture), [map, picture])
  const frame = usePart(
    map,
    "root",
    {},
    {
      "aria-label": `Market Bubbles: ${bubbles.length} stock codes`,
      className: cn(
        "relative overflow-clip outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
        className
      ),
      children: (
        <>
          <Surface />
          <BubbleNodes
            bubbles={bubbles}
            sectors={sectors}
            labels={picture.labels}
            view={view}
            hrefOf={hrefOf}
          />
        </>
      ),
    },
    "div"
  )
  return (
    <>
      {frame}
      <BubbleTooltip
        controller={tooltip}
        dismisses={(reason, target) => map.api.dismisses(reason, target)}
        view={view}
        names={names}
        sectors={sectors}
      />
    </>
  )
}

function Surface() {
  return usePart(
    bubbleMap,
    "surface",
    {},
    { className: "absolute inset-0 size-full touch-none" },
    "canvas"
  )
}

// Each bubble of a recompute as the physics takes it.
const targetsOf = Effect.fnUntraced(function* (
  bubbles: ReadonlyArray<BubbleFigures>,
  sectors: SectorLookup,
  view: BubbleView
) {
  const targets: Array<BubbleTarget> = []
  for (const figures of bubbles)
    targets.push({
      code: figures.code,
      sector: yield* sectorOf(sectors, figures.code),
      tone: (yield* bubbleTone(figures, view)) ?? 0,
      figures,
      labels: yield* bubbleLabels(figures, view),
    })
  return targets
})
