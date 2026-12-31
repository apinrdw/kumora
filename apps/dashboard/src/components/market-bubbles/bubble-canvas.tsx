import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { createTooltipController } from "@ui-sdk/react/tooltip"
import type { SectorName, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react"

import { sectorOf, type SectorLookup } from "@/lib/bubble-sectors"
import { bubbleTone, type BubbleFigures } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"

import { bubbleLabels, sectorLabels } from "./bubble-labels"
import { bubbleMap } from "./bubble-map"
import { BubbleNodes } from "./bubble-nodes"
import type { BubbleTarget } from "./bubble-physics"
import { BubbleTooltip } from "./bubble-tip"

const NO_NAMES: ReadonlyMap<StockCode, string> = new Map()
const NO_SECTORS: SectorLookup = new Map()

export interface BubbleMapHandle {
  // The link of the largest bubble the search rings, to focus.
  readonly match: () => HTMLElement | undefined
  // The canvas, showing the map as it is now: off the screen it may not.
  readonly painted: () => HTMLCanvasElement | undefined
}

// Every bubble of `bubbles` on one canvas, sized by `view`'s size metric and
// toned by its colour metric, easing between the figures each recompute
// brings, one cluster per sector of `sectors`, each labelled. A code that
// leaves shrinks out and one that joins grows in. Hovering, tapping or
// focusing a bubble grows it and shows its figures; dragging one shoves its
// neighbours aside. A bubble is a link to `hrefOf` its code, which a click
// hands to `onPick`, and a click on a sector label hands its sector to
// `onPickSector`, unless `view` shows it alone. A `search` rings the codes that
// contain it and dims the rest, without moving any. The `selected` code's
// bubble is marked, and its link is the current one.
// Decision: the bubble map is a canvas with ui-sdk nodes over it
// (apps/dashboard/docs/adr/0145-the-bubble-map-is-a-canvas-with-ui-sdk-nodes-over-it.md)
export function BubbleCanvas({
  ref,
  bubbles,
  view,
  names = NO_NAMES,
  sectors = NO_SECTORS,
  search = "",
  selected,
  hrefOf,
  onPick,
  onPickSector,
  className,
}: {
  ref?: Ref<BubbleMapHandle>
  bubbles: ReadonlyArray<BubbleFigures>
  view: BubbleView
  names?: ReadonlyMap<StockCode, string>
  sectors?: SectorLookup
  search?: string
  selected?: StockCode | undefined
  hrefOf: (code: StockCode) => string
  onPick: (code: StockCode) => void
  onPickSector: (sector: SectorName) => void
  className?: string
}) {
  const [tooltip] = useState(() => createTooltipController<BubbleFigures>())
  const tip = useRef<HTMLDivElement>(null)
  const map = usePrimitive(bubbleMap, {
    query: search.trim().toUpperCase(),
    selected,
    tooltip,
    tip,
    onPick,
    onPickSector: (sector) => {
      if (sector !== view.sector) onPickSector(sector)
    },
  })
  const picture = useMemo(
    () => ({
      targets: Effect.runSync(targetsOf(bubbles, sectors, view)),
      labels: Effect.runSync(sectorLabels(bubbles, sectors, view)),
      view,
    }),
    [bubbles, sectors, view]
  )
  useLayoutEffect(() => map.api.draw(picture), [map, picture])
  useImperativeHandle(
    ref,
    () => ({
      match: () => map.api.match(),
      painted: () => map.api.painted(),
    }),
    [map]
  )
  const frame = usePart(
    map,
    "root",
    {},
    {
      "aria-label": `Market map: ${bubbles.length} stock codes`,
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
            selected={selected}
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
        ref={tip}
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
