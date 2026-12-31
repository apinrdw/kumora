// What Market Ocean Bubbles writes on its map: each bubble's figures and each
// sector's label, made once a recompute, not each frame.
import type { SectorName } from "@workspace/relay"
import { Effect } from "effect"

import { sectorGroups, type SectorLookup } from "@/lib/bubble-sectors"
import { sizeFigure, type BubbleFigures } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"
import { changeText, pct } from "@/lib/format"

// A bubble's figures: its colour metric's, then its size metric's.
export interface BubbleLabels {
  readonly metric: string
  readonly size: string
}

// A sector's label above its cluster: its name, then its total and its
// Buy/Sell delta % or change %, toned by that %'s sign. And its group's name for a screen
// reader, of the same.
export interface SectorLabel {
  readonly name: string
  readonly figures: string
  readonly sign: number
  readonly groupName: string
}

// A sector label's two lines, in px, its gap to its cluster, and the least it
// keeps to the canvas's top. The bubbles, and the pack, keep below the band they
// leave for the top clusters' labels.
export const LABEL_HEIGHT = 28
export const LABEL_GAP = 4
export const LABEL_EDGE = 2
export const LABEL_BAND = LABEL_HEIGHT + LABEL_GAP

// Where a sector label was last drawn, for a click.
export interface LabelBox {
  readonly sector: SectorName
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

// The long sector names, shortened above a cluster.
const SHORT_SECTOR: Partial<Record<SectorName, string>> = {
  "Consumer Non-Cyclicals": "Non-Cyclicals",
  "Consumer Cyclicals": "Cyclicals",
  "Properties & Real Estate": "Property",
  "Transportation & Logistic": "Transport",
}

// A label's metric: Buy/Sell delta %, a balance, keeps its sign; a change
// shows its triangle.
// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
const metricText = (view: BubbleView, metric: number) =>
  view.colour === "delta" ? pct(metric) : changeText(metric)

export const bubbleLabels = Effect.fnUntraced(function* (
  figures: BubbleFigures,
  view: BubbleView
) {
  const metric = view.colour === "delta" ? figures.buySellDelta : figures.change
  const labels: BubbleLabels = {
    metric: metric === undefined ? "—" : yield* metricText(view, metric),
    size: yield* sizeFigure(view.size, figures.size),
  }
  return labels
})

// Each sector's label: its name, then its total of the size metric and its
// Buy/Sell delta % or change %.
export const sectorLabels = Effect.fnUntraced(function* (
  bubbles: ReadonlyArray<BubbleFigures>,
  sectors: SectorLookup,
  view: BubbleView
) {
  const labels = new Map<SectorName, SectorLabel>()
  for (const group of yield* sectorGroups(bubbles, sectors)) {
    const metric = view.colour === "delta" ? group.buySellDelta : group.change
    const total = yield* sizeFigure(view.size, group.total)
    const percent = metric === undefined ? "—" : yield* pct(metric)
    const shown = metric === undefined ? "—" : yield* metricText(view, metric)
    labels.set(group.sector, {
      name: SHORT_SECTOR[group.sector] ?? group.sector,
      figures: `${total} · ${shown}`,
      sign: metric ?? 0,
      groupName: `${group.sector}, ${total}, ${percent}`,
    })
  }
  return labels
})

// The sector label under a point, if any.
export const labelUnder = (
  boxes: ReadonlyArray<LabelBox>,
  x: number,
  y: number
) =>
  Effect.sync(
    () =>
      boxes.find(
        (box) =>
          x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
      )?.sector
  )
