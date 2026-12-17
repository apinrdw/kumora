// What /market-ocean reads from its URL (spec apinrdw/kumora#908, "URL"):
// the selected code, the recorded day and the book event a link lands on, as
// Market Live Waves reads them, the map's view as Market Ocean Bubbles reads
// it, and each tab bar's tab (spec apinrdw/kumora#983, "URL schema"). Live
// Waves' `panel` and Big only are not read.
import type { StockCode } from "@workspace/client"
import type { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import {
  parseMarketBubblesSearch,
  type MarketBubblesSearch,
} from "@/lib/market-bubbles-search"
import { parseMarketLiveSearch } from "@/lib/market-live-search"

// The Market bar's tabs.
const MarketTab = Schema.Literals(["map", "sonar", "events"])
export type MarketTab = typeof MarketTab.Type
// The Market tabs an old link's `pane` could name: there was no Events tab.
const OldMarket = Schema.Literals(["map", "sonar"])

// The Code bar's tabs.
const Pane = Schema.Literals(["sweeps", "readout", "allCodes", "tape"])
export type Pane = typeof Pane.Type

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
  readonly pane?: Pane | undefined
  readonly column?: ColumnTab | undefined
  readonly event?: string | undefined
}

const decoded = <A>(schema: Schema.Codec<A>, value: unknown) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value))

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
    Effect.map(([{ code, day, event }, map]) => ({
      code,
      day,
      market: decoded(MarketTab, raw.market) ?? decoded(OldMarket, raw.pane),
      pane: decoded(Pane, raw.pane),
      column: decoded(ColumnTab, raw.column) ?? decoded(ColumnTab, raw.pane),
      event,
      ...map,
    }))
  )
