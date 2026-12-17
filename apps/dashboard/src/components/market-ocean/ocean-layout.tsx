import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useSyncExternalStore, type ReactNode } from "react"

import { kFocus } from "@/components/k/styles"
import { useFillViewport } from "@/components/market-live/use-fill-viewport"
import { useHome, useRehomed, type HomeSlot } from "@/components/use-rehomed"
import type {
  CodeTab,
  ColumnTab,
  MarketOceanSearch,
  MarketTab,
} from "@/lib/market-ocean-search"

// Below 1280 px, from 1280 to 2559 px, and from 2560 px. In rem, as the
// layout's classes: a px breakpoint sorts after the rem ones.
type Width = "narrow" | "mid" | "wide"
const NARROW_QUERY = "(width < 80rem)"
const WIDE_QUERY = "(width >= 160rem)"
const onWidth = (changed: () => void) => {
  const queries = [NARROW_QUERY, WIDE_QUERY].map((q) => window.matchMedia(q))
  for (const query of queries) query.addEventListener("change", changed)
  return () => {
    for (const query of queries) query.removeEventListener("change", changed)
  }
}
const widthNow = (): Width =>
  window.matchMedia(NARROW_QUERY).matches
    ? "narrow"
    : window.matchMedia(WIDE_QUERY).matches
      ? "wide"
      : "mid"
// The server, and the page while it hydrates, can't know the width.
const noWidth = () => undefined
const useWidth = (): Width | undefined =>
  useSyncExternalStore(onWidth, widthNow, noWidth)

// Each bar's tabs at each width: no Events tab from 2560 px, where the
// Sonar holds the events, and a Readout tab only there.
const MARKET: Record<Width, ReadonlyArray<MarketTab>> = {
  narrow: ["map", "sonar", "events"],
  mid: ["map", "sonar", "events"],
  wide: ["map", "sonar"],
}
const CODE: Record<Width, ReadonlyArray<CodeTab>> = {
  narrow: ["sweeps", "allCodes", "watchlistSweeps", "tape"],
  mid: ["sweeps", "allCodes", "watchlistSweeps", "tape"],
  wide: ["sweeps", "readout", "allCodes", "watchlistSweeps", "tape"],
}
const COLUMN: ReadonlyArray<ColumnTab> = ["watchlist", "book"]

type Tab = MarketTab | CodeTab | ColumnTab
const NAMES: Record<Tab, string> = {
  map: "Map",
  sonar: "Sonar",
  events: "Events",
  sweeps: "Sweeps",
  readout: "Readout",
  allCodes: "All codes",
  watchlistSweeps: "Watchlist sweeps",
  tape: "Running trades",
  watchlist: "Watchlist",
  book: "Book",
}

// Each bar's tab, under its URL key: none for its default.
export type BarTabs = Pick<MarketOceanSearch, "market" | "pane" | "column">
type BarKey = keyof BarTabs
// A tab of the bar under `key`.
type TabOf<K extends BarKey> = NonNullable<BarTabs[K]>

// The bar whose tab the readout is behind at each width (the Code bar's
// from 2560 px, the Book tab below 1280 px), which an event in the URL
// shows.
const LANDING: Record<Width, BarKey | undefined> = {
  narrow: "column",
  mid: undefined,
  wide: "pane",
}

/**
 * What each bar shows at `width`: the URL's tab when the bar offers it,
 * else its first. An event in the URL shows the tab the readout is behind,
 * however it got there (a click, a link, Back or Forward, a resize), so
 * the readout's list lands on it in view; `landing` is that bar. From
 * 2560 px `market=events` shows the Sonar, which holds them.
 */
const shownTabs = (
  width: Width,
  { market, pane, column }: BarTabs,
  event: boolean,
  code: ReadonlyArray<CodeTab>
) =>
  Effect.sync(() => {
    const shownOf = <T extends Tab>(bar: ReadonlyArray<T>, tab?: T) =>
      tab !== undefined && bar.includes(tab) ? tab : bar[0]!
    const landing = event ? LANDING[width] : undefined
    return {
      market: shownOf(
        MARKET[width],
        width === "wide" && market === "events" ? "sonar" : market
      ),
      pane: landing === "pane" ? "readout" : shownOf(code, pane),
      column: landing === "column" ? "book" : (column ?? "book"),
      landing,
    }
  })

// A bar in Market Ocean's segmented look.
function Bar<T extends Tab>({
  label,
  tabs,
  onPress,
  className,
}: {
  label: string
  tabs: ReadonlyArray<T>
  // A tab pressed, the shown one too, which ui-sdk doesn't report.
  onPress: (tab: T) => void
  className: string
}) {
  return (
    <TabsList
      aria-label={label}
      className={cn(
        "flex gap-0.5 overflow-x-auto rounded-md border border-border bg-sidebar p-0.5 text-[13px]",
        className
      )}
    >
      {tabs.map((tab) => (
        // ui-sdk marks the selected tab `data-selected=""`, which the
        // project's `data-selected:` variant (`="true"`) misses.
        <TabsTab
          key={tab}
          value={tab}
          onClick={() => onPress(tab)}
          className={cn(
            "data-[selected]:bg-elevated m-0 block h-auto min-w-0 flex-auto cursor-pointer truncate rounded-sm border-0 px-2 py-1 text-center text-[13px] font-normal whitespace-nowrap text-muted-foreground hover:text-foreground data-[selected]:text-foreground",
            kFocus,
            "focus-visible:-outline-offset-2"
          )}
        >
          {NAMES[tab]}
        </TabsTab>
      ))}
    </TabsList>
  )
}

// A pane's box: it fills its cell and scrolls inside it from 1280 px, and
// below has a set height, bar the book and its readout, as tall as they
// need.
const PANE = "flex min-h-0 min-w-0 flex-col gap-2.5"
const SIZED =
  "max-[80rem]:h-[min(75svh,48rem)] min-[80rem]:contain-size *:min-h-0 *:flex-1"

// Where each re-homed pane sits at each width: the watchlist books and
// the book in their tabs below 1280 px, the readout under the book there
// and in its Code tab from 2560 px, each in its fixed cell between; the
// Sonar's event feed in the Events tab below 2560 px, under the Sonar's
// halves from there.
const BOOKS_AT: Record<Width, "tab" | "cell"> = {
  narrow: "tab",
  mid: "cell",
  wide: "cell",
}
const READOUT_AT: Record<Width, "book" | "cell" | "tab"> = {
  narrow: "book",
  mid: "cell",
  wide: "tab",
}
const FEED_AT: Record<Width, "tab" | "sonar"> = {
  narrow: "tab",
  mid: "tab",
  wide: "sonar",
}

// Below 1280 px, before the page hydrates and once it has: before, with
// no Watchlist · Book tab chosen, the book and its readout show in their
// cells; after, those cells hide, their panes in the Book tab.
const NARROW = {
  early: {
    areas:
      "[grid-template-areas:'strip'_'charts'_'book'_'readout'_'mtabs'_'market'_'codetabs'_'code']",
    cell: "",
  },
  hydrated: {
    areas:
      "[grid-template-areas:'strip'_'charts'_'ctabs'_'column'_'mtabs'_'market'_'codetabs'_'code']",
    cell: "max-[80rem]:hidden",
  },
}

// The fixed cells, each a grid area of its own.
type Cell = "strip" | "charts" | "watchlistBooks" | "book" | "readout"
type Content = Cell | "tape" | "map" | "events"

/**
 * Market Ocean's layout (spec apinrdw/kumora#908, "Layout", and
 * apinrdw/kumora#983): one CSS grid placed by width, with two tab groups
 * that hold the same panes at every width, Market (the map, the Sonar and
 * its events) and Code (the selected code's sweep log, All codes,
 * Watchlist sweeps and Running trades, and its readout from 2560 px), and a Watchlist · Book
 * bar below 1280 px. From 2560 px, four columns under the strip: the
 * watchlist books, the charts, the book over the Code group, the Market
 * group; from 1280 px the book's column stacks the book, the Code group and
 * the readout, and the charts and the book's column swap. Narrower, the
 * strip, the charts, then the Watchlist · Book, Market and Code bars, each
 * over its pane. No `sweeps` or `allCodes` (an index): the Code bar offers
 * neither. Every panel stays mounted; a pane that is a tab only at some
 * widths is re-homed, never remounted (`useRehomed`, or `useHome` for
 * the Sonar's feed).
 */
// Decision: two stable tab groups, width-only tabs re-homed
// (apps/dashboard/docs/adr/0177-market-ocean-switches-two-stable-tab-groups.md)
export function OceanLayout({
  panes,
  tabs,
  event,
  onPick,
}: {
  panes: Record<Content, ReactNode> & {
    sweeps: ReactNode | undefined
    allCodes: ReactNode | undefined
    // None on a recorded day, for now.
    watchlistSweeps: ReactNode | undefined
    sonar: (feed: HomeSlot) => ReactNode
    // The Sonar's feed as the page shows it before it hydrates, in each
    // place the feed may be: the Sonar's own, portalled, takes over.
    feed: ReactNode | undefined
  }
  tabs: BarTabs
  // Whether the URL names a book event.
  event: boolean
  // A tab picked, and whether it leaves the event.
  onPick: (picked: BarTabs, leaves: boolean) => void
}) {
  const layout = useFillViewport<HTMLDivElement>()
  const known = useWidth()
  // The server lays out 1280 to 2559 px; the client corrects it once
  // hydrated.
  const width = known ?? "mid"
  const offered = {
    market: MARKET[width],
    pane: CODE[width].filter(
      (pane) =>
        (pane !== "sweeps" &&
          pane !== "allCodes" &&
          pane !== "watchlistSweeps") ||
        panes[pane] !== undefined
    ),
  }
  const shown = Effect.runSync(shownTabs(width, tabs, event, offered.pane))
  // A pick of a tab the bar offers, written unless the URL already has
  // it: the tab a bar shows in place of the URL's (one it lacks at this
  // width) is written once picked, so it stays on a resize. In the bar the
  // event landed on, another tab leaves the event, or the readout's tab
  // would stay.
  const pick =
    <K extends BarKey>(key: K, offers: ReadonlyArray<TabOf<K>>) =>
    (tab: TabOf<K> | null) => {
      if (
        tab === null ||
        !offers.includes(tab) ||
        (tab === shown[key] && tab === tabs[key])
      )
        return
      onPick({ [key]: tab }, shown.landing === key && tab !== shown[key])
    }
  // A press is a click (the bar's `onPress`), so of the tabs' changes only
  // the arrow keys, Home and End pick.
  const keyed =
    <K extends BarKey>(key: K, offers: ReadonlyArray<TabOf<K>>) =>
    (tab: TabOf<K> | null, { reason }: { reason: string }) => {
      if (reason === "list-navigation") pick(key, offers)(tab)
    }
  const at = <P extends string>(of: Record<Width, P>) =>
    known === undefined ? undefined : of[known]
  const narrow = NARROW[known === undefined ? "early" : "hydrated"]
  // The Sonar's feed until the page hydrates.
  const early = known === undefined ? panes.feed : undefined
  const books = at(BOOKS_AT)
  const watchlist = useRehomed(panes.watchlistBooks, {
    place: books,
    serverPlace: "cell",
  })
  const book = useRehomed(panes.book, { place: books, serverPlace: "cell" })
  const readout = useRehomed(panes.readout, {
    place: at(READOUT_AT),
    serverPlace: "cell",
  })
  const feed = useHome({ place: at(FEED_AT) })
  const cell = (area: Cell, children: ReactNode, className: string) => (
    <div data-area={area} className={cn(PANE, className)}>
      {children}
    </div>
  )
  const panel = (
    value: Tab,
    children: ReactNode,
    className: string = SIZED
  ) => (
    <TabsPanel
      key={value}
      value={value}
      keepMounted
      data-area={value}
      className={cn(PANE, "p-0", className)}
    >
      {children}
    </TabsPanel>
  )
  return (
    <div
      ref={layout}
      data-layout="market-ocean"
      className={cn(
        "grid gap-2.5",
        narrow.areas,
        "min-[80rem]:min-h-(--fill)",
        // 1280 px.
        "min-[80rem]:grid-cols-[minmax(0,1.05fr)_minmax(16rem,.8fr)_minmax(0,1.7fr)_minmax(16rem,1.1fr)] min-[80rem]:grid-rows-[auto_auto_auto_auto_minmax(12rem,1fr)_auto] min-[80rem]:[grid-template-areas:'strip_strip_strip_strip'_'watch_book_charts_mtabs'_'watch_book_charts_market'_'watch_codetabs_charts_market'_'watch_code_charts_market'_'watch_readout_charts_market']",
        // 2560 px.
        "min-[160rem]:grid-cols-[minmax(0,7.6fr)_minmax(0,5.5fr)_minmax(0,2.9fr)_minmax(0,4fr)] min-[160rem]:grid-rows-[auto_auto_auto_auto_minmax(12rem,1fr)] min-[160rem]:[grid-template-areas:'strip_strip_strip_strip'_'watch_charts_book_mtabs'_'watch_charts_book_market'_'watch_charts_codetabs_market'_'watch_charts_code_market']"
      )}
    >
      {cell("strip", panes.strip, "[grid-area:strip]")}
      {cell("charts", panes.charts, "[grid-area:charts] min-[80rem]:min-h-min")}
      {cell(
        "watchlistBooks",
        watchlist.at("cell"),
        "[grid-area:watch] contain-size max-[80rem]:hidden"
      )}
      {cell(
        "book",
        book.at("cell"),
        cn("min-h-min [grid-area:book]", narrow.cell)
      )}
      {cell(
        "readout",
        readout.at("cell"),
        cn("min-h-min [grid-area:readout] min-[160rem]:hidden", narrow.cell)
      )}
      {/* Only below 1280 px does a Watchlist · Book tab show. */}
      <Tabs
        value={width === "narrow" ? shown.column : null}
        onValueChange={keyed("column", COLUMN)}
        className="contents"
      >
        {width === "narrow" && (
          <Bar
            label="Watchlist and Book"
            tabs={COLUMN}
            onPress={pick("column", COLUMN)}
            className="[grid-area:ctabs] min-[80rem]:hidden"
          />
        )}
        {panel(
          "watchlist",
          watchlist.at("tab"),
          cn("[grid-area:column]", SIZED)
        )}
        {panel(
          "book",
          <>
            {book.at("tab")}
            {readout.at("book")}
          </>,
          "[grid-area:column]"
        )}
      </Tabs>
      <Tabs
        value={shown.market}
        onValueChange={keyed("market", offered.market)}
        className="contents"
      >
        <Bar
          label="Market"
          tabs={offered.market}
          onPress={pick("market", offered.market)}
          className="[grid-area:mtabs]"
        />
        {panel("map", panes.map, cn("[grid-area:market]", SIZED))}
        {panel(
          "sonar",
          panes.sonar({
            here: feed.at(
              "sonar",
              <div className="hidden min-[160rem]:contents">{early}</div>
            ),
            into: feed.into,
          }),
          cn("[grid-area:market]", SIZED)
        )}
        {panel(
          "events",
          <>
            {panes.events}
            {feed.at("tab", early)}
          </>,
          "[grid-area:market] max-[80rem]:h-[min(75svh,48rem)] min-[80rem]:contain-size"
        )}
      </Tabs>
      <Tabs
        value={shown.pane}
        onValueChange={keyed("pane", offered.pane)}
        className="contents"
      >
        <Bar
          label="Code"
          tabs={offered.pane}
          onPress={pick("pane", offered.pane)}
          className="[grid-area:codetabs]"
        />
        {panes.sweeps !== undefined &&
          panel("sweeps", panes.sweeps, cn("[grid-area:code]", SIZED))}
        {panel(
          "readout",
          readout.at("tab"),
          "[grid-area:code] min-h-0 overflow-y-auto contain-size"
        )}
        {panes.allCodes !== undefined &&
          panel("allCodes", panes.allCodes, cn("[grid-area:code]", SIZED))}
        {panes.watchlistSweeps !== undefined &&
          panel(
            "watchlistSweeps",
            panes.watchlistSweeps,
            cn("[grid-area:code]", SIZED)
          )}
        {/* The tape fills its pane, in place of Live Waves' set height: from
            1280 to 2559 px its row may be as short as 12rem. */}
        {panel(
          "tape",
          panes.tape,
          cn(
            "[grid-area:code] [&_[data-frame]]:h-auto [&_[data-frame]]:min-h-0 [&_[data-frame]]:flex-1",
            SIZED
          )
        )}
      </Tabs>
      {watchlist.portal}
      {book.portal}
      {readout.portal}
    </div>
  )
}
