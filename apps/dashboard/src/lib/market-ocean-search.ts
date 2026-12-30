// What /market-ocean reads from its URL (spec apinrdw/kumora#908, "URL"):
// the selected code, the recorded day and the book event a link lands on, as
// Market Live Waves reads them, the map's view as Market Ocean Bubbles reads
// it, each tab bar's tab (spec apinrdw/kumora#983, "URL schema") and the
// Breadth pane's group (spec apinrdw/kumora#1022). Live
// Waves' `panel` and Big only are not read.
import type { StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import {
  parseMarketBubblesSearch,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"
import { parseMarketLiveSearch } from "@/lib/market-live-search"
import { BreadthGroup } from "@/lib/breadth-group"

// The Market bar's tabs.
const MarketTab = Schema.Literals(["map", "sonar", "events", "breadth"])
export type MarketTab = typeof MarketTab.Type
// The Market tabs an old link's `pane` could name: there was no Events tab.
const OldMarket = Schema.Literals(["map", "sonar"])

// The Code bar's tabs. An old link's `readout` or `tape` parses as none: the
// readout left the bar for a cell under the book, and Running trades left
// the page (spec apinrdw/kumora#996).
const CodeTab = Schema.Literals(["sweeps", "allCodes", "watchlistSweeps"])
export type CodeTab = typeof CodeTab.Type

// The phone's Watchlist · Book bar's tabs.
const ColumnTab = Schema.Literals(["watchlist", "book"])
export type ColumnTab = typeof ColumnTab.Type

// Decision: two stable tab groups, width-only tabs re-homed
// (apps/dashboard/docs/adr/0177-market-ocean-switches-two-stable-tab-groups.md)
export interface MarketOceanSearch extends MarketBubblesSearch {
  readonly code?: StockCode | undefined
  readonly day?: WibDate | undefined
  // Each bar's tab; none for its default.
  readonly market?: MarketTab | undefined
  // The Code bar's, under the key `pane`, as links before #983 named it.
  readonly pane?: CodeTab | undefined
  readonly column?: ColumnTab | undefined
  // The Breadth pane's group sub-tab (spec apinrdw/kumora#1022).
  readonly breadth?: BreadthGroup | undefined
  readonly event?: string | undefined
}

/**
 * Keeps the fields that parse and drops anything else, so a stale link
 * still opens the page; a dropped one is set `undefined`, as
 * parseMarketLiveSearch does. A link from before the Market and Watchlist
 * · Book bars named every tab `pane`: its `map` or `sonar` reads as
 * `market`, and its `watchlist` or `book` as `column`, unless that key
 * parses itself.
 */
export const parseMarketOceanSearch = (
  raw: Record<string, unknown>
): Effect.Effect<MarketOceanSearch> =>
  Effect.all([parseMarketLiveSearch(raw), parseMarketBubblesSearch(raw)]).pipe(
    Effect.map(([{ code, day, event }, map]) => {
      const market = Schema.decodeUnknownOption(MarketTab)
      const column = Schema.decodeUnknownOption(ColumnTab)
      return {
        code,
        day,
        market: Option.getOrUndefined(
          Option.orElse(market(raw.market), () =>
            Schema.decodeUnknownOption(OldMarket)(raw.pane)
          )
        ),
        pane: Option.getOrUndefined(
          Schema.decodeUnknownOption(CodeTab)(raw.pane)
        ),
        column: Option.getOrUndefined(
          Option.orElse(column(raw.column), () => column(raw.pane))
        ),
        breadth: Option.getOrUndefined(
          Schema.decodeUnknownOption(BreadthGroup)(raw.breadth)
        ),
        event,
        ...map,
      }
    })
  )
