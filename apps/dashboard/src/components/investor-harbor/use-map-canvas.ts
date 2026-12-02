// Investor Harbor's frame (map-canvas.ts) as the map uses it: refitted on a new
// layout or what its filters hide, and drawn anew with its scene. A reload or
// revalidation of the same picture keeps its viewport, and a revalidation what
// the reader has dragged; another focus or trading day doesn't, though it may be
// laid out the same.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import type { CanvasRect } from "@ui-sdk/core"
import { usePrimitive } from "@ui-sdk/react/primitive"
import { createTooltipController } from "@ui-sdk/react/tooltip"
import { Effect } from "effect"
import { useContext, useEffect, useLayoutEffect, useState } from "react"

import type { Filter } from "@/lib/investor-harbor-filters"
import type { Layout } from "@/lib/investor-harbor-layout"

import { mapCanvas } from "./map-canvas"
import type { Size } from "./map-fit"
import type { Place } from "./map-paint"
import type { Scene } from "./map-scene"
import { PointingContext } from "./pointing"

// The px of the map's top that the search (investor-harbor.tsx) and the view's buttons
// (investor-harbor-graph.tsx) lie over: a fit shows the map below it, and the notes
// over the map start there.
export const OVER_TOP = 60

export function useMapCanvas({
  map,
  layout,
  extent,
  extentOver,
  hidden,
  size,
  legend,
  scene,
  searched,
  onSelect,
  onRefocus,
  selected,
}: {
  // The focus and trading day drawn, as the graph's key names them.
  readonly map: string
  readonly layout: Layout | undefined
  readonly extent: CanvasRect | undefined
  readonly extentOver: (
    moved: ReadonlyMap<string, Place>
  ) => CanvasRect | undefined
  // What the legend's filters hide: another set, whatever is in it, refits.
  readonly hidden: ReadonlySet<Filter>
  readonly size: Size | undefined
  // The room the legend takes in the bottom left corner.
  readonly legend: Size
  readonly scene: Scene | undefined
  readonly searched: string | undefined
  // The node selected, ringed.
  readonly selected: string | undefined
  // None while its next picture is laid out.
  readonly onSelect: ((id: string | null) => void) | undefined
  readonly onRefocus: ((id: string) => void) | undefined
}) {
  const [tooltip] = useState(() => createTooltipController<string>())
  const pointing = useContext(PointingContext)
  const canvas = usePrimitive(mapCanvas, {
    extent: size && extent,
    extentOver,
    dragOn: [layout, map],
    size,
    over: { top: OVER_TOP, corner: legend },
    scene,
    fitOn: [layout, hidden],
    tooltip,
    onSelect,
    onRefocus,
    onActive: (id) => pointing && Effect.runSync(pointing.mark(id)),
  })
  useEffect(() => {
    if (pointing === undefined) return
    const point = () => canvas.api.point(pointing.row())
    const stop = pointing.onRow(point)
    point()
    return () => {
      stop()
      Effect.runSync(pointing.mark(null))
    }
  }, [canvas, pointing])
  // Before the browser paints what React rendered.
  useLayoutEffect(
    () =>
      canvas.api.draw(scene && layout && { scene, layout, searched, selected }),
    [canvas, scene, layout, searched, selected]
  )
  return { canvas, tooltip }
}
