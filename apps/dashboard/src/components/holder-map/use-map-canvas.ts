// The Holder map's frame (map-canvas.ts) as the map uses it: the viewport
// drawn, refitted on a new layout, a resize or the Off list toggled. A
// reload or revalidation of the same picture keeps it.
import type { CanvasRect } from "@ui-sdk/core"
import { usePrimitive } from "@ui-sdk/react/primitive"
import { useState } from "react"

import type { Layout } from "@/lib/holder-map-layout"

import { mapCanvas, UNFITTED } from "./map-canvas"

export function useMapCanvas({
  layout,
  extent,
  showOffList,
  width,
}: {
  readonly layout: Layout | undefined
  readonly extent: CanvasRect | undefined
  readonly showOffList: boolean
  readonly width: number | undefined
}) {
  const [view, setView] = useState(UNFITTED)
  const canvas = usePrimitive(mapCanvas, {
    extent: width === undefined ? undefined : extent,
    fitOn: [layout, showOffList, width],
    onViewportChange: setView,
  })
  return { canvas, view }
}
