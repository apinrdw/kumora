// What the bubble map's view can hold (market-bubbles-search.ts): its size and
// colour metrics, windows, Top N and sector. Kept from the map's figures
// (bubbles.ts), because every page loads what a route's URL parser imports.
import type { SectorName } from "@workspace/relay"

export const BUBBLE_WINDOWS = [
  "30s",
  "1m",
  "5m",
  "15m",
  "30m",
  "1h",
  "D",
] as const
export type BubbleWindow = (typeof BUBBLE_WINDOWS)[number]

export const SIZE_METRICS = ["value", "volume", "freq"] as const
export type SizeMetric = (typeof SIZE_METRICS)[number]

// The colour metrics as the URL names them: "delta" is Buy/Sell delta %.
export const COLOUR_METRICS = ["delta", "change"] as const
export type ColourMetric = (typeof COLOUR_METRICS)[number]

export const TOP_NS = [100, 50, "all"] as const
export type TopN = (typeof TOP_NS)[number]

export interface BubbleView {
  readonly size: SizeMetric
  readonly colour: ColourMetric
  readonly window: BubbleWindow
  readonly top: TopN
  // One sector's codes, or every sector's when none.
  readonly sector?: SectorName | undefined
}
