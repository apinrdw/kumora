// What /market-ocean reads from its URL (spec apinrdw/kumora#908, "URL"):
// the selected code, the recorded day and the book event a link lands on, as
// Market Live Waves reads them, the map's view as Market Ocean Bubbles reads
// it, and the pane a tabbed column shows. Live Waves' `panel` and Big only
// are not read.
import type { StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import {
  parseMarketBubblesSearch,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"
import { parseMarketLiveSearch } from "@/lib/market-live-search"

// The panes a tabbed column can show: the flow column's All codes and
// Running trades.
const PANES = ["allCodes", "tape"] as const
const Pane = Schema.Literals(PANES)
export type Pane = typeof Pane.Type

export interface MarketOceanSearch extends MarketBubblesSearch {
  readonly code?: StockCode | undefined
  readonly day?: WibDate | undefined
  // The pane shown; none for each column's first.
  readonly pane?: Pane | undefined
  readonly event?: string | undefined
}

/**
 * Keeps the fields that parse and drops anything else, so a stale link
 * still opens the page; a dropped one is set `undefined`, as
 * parseMarketLiveSearch does.
 */
export const parseMarketOceanSearch = (
  raw: Record<string, unknown>
): Effect.Effect<MarketOceanSearch> =>
  Effect.all([parseMarketLiveSearch(raw), parseMarketBubblesSearch(raw)]).pipe(
    Effect.map(([{ code, day, event }, map]) => ({
      code,
      day,
      pane: Option.getOrUndefined(Schema.decodeUnknownOption(Pane)(raw.pane)),
      event,
      ...map,
    }))
  )
