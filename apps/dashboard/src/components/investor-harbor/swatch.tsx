// The dots that stand for the map's beside a text: the chip bar's chips', the
// as-of strip's, and the side panel's holder rows' and node rows'.
import { cn } from "@workspace/ui/lib/utils"

import type { Band } from "@/lib/investor-harbor-graph"

import { Dot } from "./map-drawing"
import { KIND_COLOR, KIND_SHAPE, type SceneNode } from "./map-scene"

export type DotSwatch = Pick<SceneNode, "shape" | "look" | "color" | "mark">

export const HOLDER_SWATCH = {
  shape: KIND_SHAPE.holder,
  look: "filled",
  // Of no one origin.
  color: "var(--text-secondary)",
} as const satisfies DotSwatch

export const STOCK_SWATCH = {
  shape: KIND_SHAPE.stock,
  look: "filled",
  color: KIND_COLOR.stock,
} as const satisfies DotSwatch

export const OWNER_SWATCH = {
  shape: KIND_SHAPE.owner,
  look: "filled",
  color: KIND_COLOR.owner,
} as const satisfies DotSwatch

const HOLDER_BANDS: Record<Band, DotSwatch> = {
  "5%": HOLDER_SWATCH,
  "1%": { ...HOLDER_SWATCH, look: "outlined" },
}

// Each band's, by what the focus's bands are of: a holder's stocks, else
// holders.
export const BAND_SWATCH: Record<
  "stock" | "holder" | "custodian",
  Record<Band, DotSwatch>
> = {
  stock: HOLDER_BANDS,
  holder: {
    "5%": STOCK_SWATCH,
    "1%": { ...STOCK_SWATCH, look: "outlined" },
  },
  custodian: HOLDER_BANDS,
}

export function Swatch({
  dot,
  className,
}: {
  // Its room is kept for none.
  dot: DotSwatch | undefined
  className?: string
}) {
  return (
    <svg
      aria-hidden
      viewBox="-8 -8 16 16"
      className={cn("size-4 shrink-0", className)}
    >
      {dot && <Dot {...dot} radius={6} />}
    </svg>
  )
}
