import { Tabs, TabsPanel } from "@ui-sdk/react/tabs"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Activity, useSyncExternalStore, type ReactNode } from "react"

import { KTabBar } from "@/components/k/tab-bar"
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
// Sonar holds the events; Breadth at every width. The Code bar's are the
// same at every width.
const MARKET: Record<Width, ReadonlyArray<MarketTab>> = {
  narrow: ["map", "sonar", "events", "breadth"],
  mid: ["map", "sonar", "events", "breadth"],
  wide: ["map", "sonar", "breadth"],
}
const CODE: ReadonlyArray<CodeTab> = ["sweeps", "watchlistSweeps", "allCodes"]
const COLUMN: ReadonlyArray<ColumnTab> = ["watchlist", "book"]

type Tab = MarketTab | CodeTab | ColumnTab
const NAMES: Record<Tab, string> = {
  map: "Map",
  sonar: "Sonar",
  events: "Events",
  breadth: "Breadth",
  sweeps: "Sweeps",
  allCodes: "All codes",
  watchlistSweeps: "Watchlist sweeps",
  watchlist: "Watchlist",
  book: "Book",
}

// Each bar's tab, under its URL key: none for its default.
export type BarTabs = Pick<MarketOceanSearch, "market" | "pane" | "column">
type BarKey = keyof BarTabs
// A tab of the bar under `key`.
type TabOf<K extends BarKey> = NonNullable<BarTabs[K]>

/**
 * What each bar shows at `width`: the URL's tab when the bar offers it,
 * else its first. Below 1280 px an event in the URL shows the Book tab,
 * which holds the readout, however it got there (a click, a link, Back or
 * Forward, a resize), so the readout's list lands on it in view; `landing`
 * is that bar. From 1280 px the readout is in view under the book, and no
 * bar moves. From 2560 px `market=events` shows the Sonar, which holds
 * them.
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
    const landing: BarKey | undefined =
      event && width === "narrow" ? "column" : undefined
    return {
      market: shownOf(
        MARKET[width],
        width === "wide" && market === "events" ? "sonar" : market
      ),
      pane: shownOf(code, pane),
      column: landing === "column" ? "book" : (column ?? "book"),
      landing,
    }
  })

// A bar in Market Ocean's segmented look.
function Bar<T extends Tab>({
  label,
  tabs,
  onPick,
  className,
}: {
  label: string
  tabs: ReadonlyArray<T>
  onPick: (tab: T) => void
  className: string
}) {
  return (
    <KTabBar
      label={label}
      tabs={tabs.map((tab) => ({ value: tab, label: NAMES[tab] }))}
      onPick={onPick}
      className={className}
    />
  )
}

// A pane's box: it fills its cell and scrolls inside it from 1280 px, and
// below has a set height, bar the book and its readout, as tall as they
// need.
const PANE = "flex min-h-0 min-w-0 flex-col gap-2.5"
const SIZED =
  "max-[80rem]:h-[min(75svh,48rem)] min-[80rem]:contain-size *:min-h-0 *:flex-1"

// Where each re-homed pane sits at each width: the watchlist books and
// the book in their tabs below 1280 px, the readout under the book there,
// each in its fixed cell from 1280 px; the Sonar's event feed in the
// Events tab below 2560 px, under the Sonar's halves from there.
const BOOKS_AT: Record<Width, "tab" | "cell"> = {
  narrow: "tab",
  mid: "cell",
  wide: "cell",
}
const READOUT_AT: Record<Width, "book" | "cell"> = {
  narrow: "book",
  mid: "cell",
  wide: "cell",
}
const FEED_AT: Record<Width, "tab" | "sonar"> = {
  narrow: "tab",
  mid: "tab",
  wide: "sonar",
}

// The Market tabs that show some of the Sonar, which draws the feed the
// Events tab holds below 2560 px, and of Breadth.
const SONAR_UNDER: ReadonlyArray<MarketTab> = ["sonar", "events"]
const BREADTH_UNDER: ReadonlyArray<MarketTab> = ["breadth"]

// A Market pane at rest unless the tab `shown` is one it is `under`: React
// keeps its state and DOM, and stops its effects.
function Resting({
  under,
  shown,
  children,
}: {
  under: ReadonlyArray<MarketTab>
  shown: MarketTab
  children: ReactNode
}) {
  return (
    <Activity mode={under.includes(shown) ? "visible" : "hidden"}>
      {children}
    </Activity>
  )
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
type Content = Cell | "map" | "events" | "breadth"

/**
 * Market Ocean's layout (spec apinrdw/kumora#908, "Layout", and
 * apinrdw/kumora#983): one CSS grid placed by width, with two tab groups
 * that hold the same panes at every width, Market (the map, the Sonar and
 * its events, and Breadth) and Code (the selected code's sweep log,
 * Watchlist sweeps, and All codes), and a Watchlist · Book bar below
 * 1280 px. The readout sits right under the book at every width (spec
 * apinrdw/kumora#996). From 2560 px, four columns under the strip: the
 * watchlist books, the charts, the book over its readout over the Code
 * group, the Market group; from 1280 px the charts and the book's column
 * swap. Narrower, the strip, the charts, then the Watchlist · Book, Market
 * and Code bars, each over its pane, the readout under the book in the
 * Book tab. No `sweeps` or `allCodes` (an index): the Code bar offers
 * neither. Every panel stays mounted; a pane that is a tab only at some
 * widths is re-homed, never remounted (`useRehomed`, or `useHome` for
 * the Sonar's feed). The Sonar and Breadth rest while another tab covers
 * them: they keep their state and their DOM, and React stops their effects.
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
    // Whether its tab is the one shown: hidden, it loads no day.
    watchlistSweeps: (shown: boolean) => ReactNode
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
    pane: CODE.filter((pane) => panes[pane] !== undefined),
  }
  const shown = Effect.runSync(shownTabs(width, tabs, event, offered.pane))
  // Every pick is written, the shown tab's too: it may be the tab a bar
  // shows in place of the URL's (one it lacks at this width), which then
  // stays on a resize, or a switch back made before the last pick lands. The
  // router writes nothing when the URL already has it. In the bar the event
  // landed on, another tab leaves the event, or the readout's tab would stay.
  const pick =
    <K extends BarKey>(key: K) =>
    (tab: TabOf<K>) =>
      onPick({ [key]: tab }, shown.landing === key && tab !== shown[key])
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
        "min-[80rem]:grid-cols-[minmax(0,1.05fr)_minmax(16rem,.8fr)_minmax(0,1.7fr)_minmax(16rem,1.1fr)] min-[80rem]:grid-rows-[auto_auto_auto_auto_auto_minmax(12rem,1fr)] min-[80rem]:[grid-template-areas:'strip_strip_strip_strip'_'watch_book_charts_mtabs'_'watch_book_charts_market'_'watch_readout_charts_market'_'watch_codetabs_charts_market'_'watch_code_charts_market']",
        // 2560 px.
        "min-[160rem]:grid-cols-[minmax(0,7.6fr)_minmax(0,5.5fr)_minmax(0,2.9fr)_minmax(0,4fr)] min-[160rem]:[grid-template-areas:'strip_strip_strip_strip'_'watch_charts_book_mtabs'_'watch_charts_book_market'_'watch_charts_readout_market'_'watch_charts_codetabs_market'_'watch_charts_code_market']"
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
        cn("min-h-min [grid-area:readout]", narrow.cell)
      )}
      {/* Only below 1280 px does a Watchlist · Book tab show. */}
      <Tabs
        value={width === "narrow" ? shown.column : null}
        className="contents"
      >
        {width === "narrow" && (
          <Bar
            label="Watchlist and Book"
            tabs={COLUMN}
            onPick={pick("column")}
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
      <Tabs value={shown.market} className="contents">
        <Bar
          label="Market"
          tabs={offered.market}
          onPick={pick("market")}
          className="[grid-area:mtabs]"
        />
        {panel("map", panes.map, cn("[grid-area:market]", SIZED))}
        {panel(
          "sonar",
          <Resting under={SONAR_UNDER} shown={shown.market}>
            {panes.sonar({
              here: feed.at(
                "sonar",
                <div className="hidden min-[160rem]:contents">{early}</div>
              ),
              into: feed.into,
            })}
          </Resting>,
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
        {panel(
          "breadth",
          <Resting under={BREADTH_UNDER} shown={shown.market}>
            {panes.breadth}
          </Resting>,
          cn("[grid-area:market]", SIZED)
        )}
      </Tabs>
      <Tabs value={shown.pane} className="contents">
        <Bar
          label="Code"
          tabs={offered.pane}
          onPick={pick("pane")}
          className="[grid-area:codetabs]"
        />
        {panes.sweeps !== undefined &&
          panel("sweeps", panes.sweeps, cn("[grid-area:code]", SIZED))}
        {panel(
          "watchlistSweeps",
          panes.watchlistSweeps(shown.pane === "watchlistSweeps"),
          cn("[grid-area:code]", SIZED)
        )}
        {panes.allCodes !== undefined &&
          panel("allCodes", panes.allCodes, cn("[grid-area:code]", SIZED))}
      </Tabs>
      {watchlist.portal}
      {book.portal}
      {readout.portal}
    </div>
  )
}
