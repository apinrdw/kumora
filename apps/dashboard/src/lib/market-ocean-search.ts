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

export interface MarketOceanSearch extends MarketBubblesSearch {
  readonly code?: StockCode | undefined
  readonly day?: WibDate | undefined
  // Each bar's tab; none for its first.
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

// Until Market Ocean's Market and Code bars land (apinrdw/kumora#985), its
// bars read one pane, as they did before the three keys: the Code tab, else
// the Market tab, else the Watchlist · Book tab. The Sonar holds the events.
export type BarPane = "map" | "sonar" | Pane | ColumnTab
export const barPane = ({
  pane,
  market,
  column,
}: MarketOceanSearch): BarPane | undefined =>
  pane ?? (market === "events" ? "sonar" : market) ?? column

const isPane = Schema.is(Pane)
const isOldMarket = Schema.is(OldMarket)
const isColumnTab = Schema.is(ColumnTab)

// The keys that show `pane` alone, for a bar's pick.
export const barKeys = (pane: BarPane) => ({
  market: isOldMarket(pane) ? pane : undefined,
  pane: isPane(pane) ? pane : undefined,
  column: isColumnTab(pane) ? pane : undefined,
})

// The search as the URL keeps it until then: the bars' one pane in today's
// `pane`, which the parser reads back into its key.
export const urlOfBarPane = (search: MarketOceanSearch) =>
  ({
    ...search,
    market: undefined,
    column: undefined,
    pane: barPane(search),
  }) as MarketOceanSearch
