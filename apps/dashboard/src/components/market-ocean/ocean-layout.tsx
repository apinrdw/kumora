import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useCallback, useId, useSyncExternalStore, type ReactNode } from "react"

import { PanelTabs } from "@/components/market-live/panel-tabs"
import { useFillViewport } from "@/components/market-live/use-fill-viewport"
import { NoSweeps } from "@/components/market-ocean/ocean-panes"
import { PANES, type Pane } from "@/lib/market-ocean-search"

// What the page hands the layout: each pane's content.
type Content =
  | "strip"
  | "watchlistBooks"
  | "book"
  | "sweeps"
  | "charts"
  | "allCodes"
  | "tape"
  | "map"
  | "sonar"

// The panes a code can lack: an index has no sweep log and no All codes.
type Optional = "sweeps" | "allCodes"

// The bars' panes: the flow column's from 2560 px, the right column's from
// 1280 px, and every pane below.
const FLOW = ["allCodes", "tape"] as const satisfies ReadonlyArray<Pane>
const SIDE: ReadonlyArray<Pane> = ["map", "sonar", "allCodes", "tape"]

const NAMES: Record<Pane, string> = {
  map: "Map",
  sonar: "Sonar",
  sweeps: "Sweeps",
  allCodes: "All codes",
  tape: "Tape",
  watchlist: "Watchlist",
  book: "Book",
}
const WIDE_NAMES: Record<Pane, string> = { ...NAMES, tape: "Running trades" }

// `pane` when the bar has it, else the bar's first.
const shownOf = (bar: ReadonlyArray<Pane>, pane: Pane | undefined) =>
  Effect.sync(() => (pane !== undefined && bar.includes(pane) ? pane : bar[0]!))

// Hidden by width, in rem: a px breakpoint sorts after the rem ones. Below
// 1280 px; from 1280 to 2559 px.
const NARROW_HIDDEN = "max-[80rem]:hidden"
const MID_HIDDEN = "min-[80rem]:max-[160rem]:hidden"

// Below 1280 px, where `NARROW_HIDDEN` hides every pane but the tab bar's,
// the book and its readout are behind a tab. None on the server.
const BEHIND_TAB = "(width < 80rem)"
const onBehindTab = (changed: () => void) => {
  const query = window.matchMedia(BEHIND_TAB)
  query.addEventListener("change", changed)
  return () => query.removeEventListener("change", changed)
}
const behindTab = () => window.matchMedia(BEHIND_TAB).matches
const notBehindTab = () => false

/**
 * The pane the bars show for the URL's `pane` and `event`. Where the readout
 * is behind a tab, an event shows the Book tab, however it reached the URL
 * (a click, a link, Back or Forward, a resize), so the readout's list lands
 * on it in view; picking another tab there `leaves` the event, or the Book
 * tab would stay.
 */
export function useEventPane(
  pane: Pane | undefined,
  event: string | undefined
) {
  const behind = useSyncExternalStore(onBehindTab, behindTab, notBehindTab)
  const landing = behind && event !== undefined
  const leaves = useCallback(
    (next: Pane) => landing && next !== "book",
    [landing]
  )
  return { pane: landing ? ("book" as const) : pane, leaves }
}

// Each area's place, by width, as literal class names so Tailwind finds
// them. Below 1280 px the tab bar's panes share one cell under it; from
// 1280 px the map, the Sonar and the flow share the right column's. There,
// the charts and the book (and, from 2560 px, the map) are as tall as they
// need and set the rows; every other area is sized out of its content
// (`contain-size`), fills its cell and scrolls inside it. The sweep log's
// own 420 px floor, which Live Waves keeps, gives way to its cell.
// Only the last row is flexible, at least 12rem so the sweep log and the
// Sonar keep some height: the book in an `fr` row ran past it, under the
// sweep log (apinrdw/kumora#947).
const PLACE = {
  strip: "[grid-area:strip]",
  charts: "[grid-area:charts] min-[80rem]:min-h-min",
  watchlistBooks:
    "[grid-area:pane] min-[80rem]:[grid-area:watchlistBooks] min-[80rem]:contain-size",
  book: "[grid-area:pane] min-[80rem]:[grid-area:book] min-[80rem]:min-h-min",
  sweeps:
    "[grid-area:pane] *:min-h-0 *:flex-1 min-[80rem]:[grid-area:sweeps] min-[80rem]:contain-size",
  flow: "[grid-area:pane] min-[80rem]:[grid-area:side] min-[80rem]:contain-size min-[160rem]:[grid-area:flow]",
  map: "[grid-area:pane] min-[80rem]:[grid-area:side] min-[80rem]:contain-size min-[160rem]:[grid-area:map] min-[160rem]:min-h-auto min-[160rem]:contain-none",
  sonar:
    "[grid-area:pane] min-[80rem]:[grid-area:side] min-[80rem]:contain-size min-[160rem]:[grid-area:sonar]",
} as const
type Area = keyof typeof PLACE

// The panes each tabbed area holds, as the bars name them.
type Tabbed = Exclude<Area, "strip" | "charts">
const HOLDS: Record<Tabbed, ReadonlyArray<Pane>> = {
  watchlistBooks: ["watchlist"],
  book: ["book"],
  sweeps: ["sweeps"],
  flow: FLOW,
  map: ["map"],
  sonar: ["sonar"],
}
// The areas the right column's tabs switch from 1280 px.
const IN_SIDE: ReadonlyArray<Tabbed> = ["flow", "map", "sonar"]

// A tabbed area's classes: a set height below 1280 px, and hidden where its
// bar shows another pane (`narrow` below 1280 px, `side` from 1280 px).
const tabbedClass = (area: Tabbed, narrow: Pane, side: Pane) =>
  Effect.sync(() => {
    const holds = HOLDS[area]
    const hidden = [
      !holds.includes(narrow) && NARROW_HIDDEN,
      IN_SIDE.includes(area) && !holds.includes(side) && MID_HIDDEN,
    ]
    return cn("max-[80rem]:h-[min(75svh,48rem)]", hidden)
  })

/**
 * Market Ocean's layout (spec apinrdw/kumora#908, "Layout"; layout D of its
 * prototype). From 2560 px, five columns under the strip: the watchlist
 * books; All codes and the tape, as tabs; the charts; the selected code's
 * book over its sweep log; the map over the Sonar. From 1280 px, four: the
 * map, the Sonar, All codes and the tape share the right column's tabs.
 * Both are at least as tall as the window below them, the charts and the
 * book setting the rows, and every other pane scrolls inside its cell. Narrower, the strip, the charts, then one tab bar showing one
 * pane at a time. `pane`, kept by the page in its URL, is the tab each bar
 * shows when it has it, else its first. A hidden pane stays mounted (hidden
 * by CSS), so the tape keeps the page's socket and the map its state. No
 * `sweeps` or `allCodes` (an index): no bar offers it, as Live Waves'
 * layout B; the sweeps area, fixed from 1280 px, says why it is empty.
 */
export function OceanLayout({
  panes,
  pane,
  onPane,
}: {
  panes: Record<Exclude<Content, Optional>, ReactNode> &
    Record<Optional, ReactNode | undefined>
  pane: Pane | undefined
  onPane: (pane: Pane) => void
}) {
  const layout = useFillViewport<HTMLDivElement>()
  const id = useId()
  const has = (name: Pane) =>
    (name !== "sweeps" && name !== "allCodes") || panes[name] !== undefined
  const bars = {
    narrow: PANES.filter(has),
    side: SIDE.filter(has),
    flow: FLOW.filter(has),
  }
  const narrow = Effect.runSync(shownOf(bars.narrow, pane))
  const side = Effect.runSync(shownOf(bars.side, pane))
  const flow = Effect.runSync(shownOf(bars.flow, pane))
  // A tab controls its pane's element.
  const idOf = (name: Pane) => `${id}-${name}`
  const cell = (
    area: Area,
    children: ReactNode,
    className?: string,
    cellId?: string
  ) => (
    <div
      key={area}
      data-area={area}
      id={cellId}
      className={cn(
        "flex min-h-0 min-w-0 flex-col gap-2.5",
        PLACE[area],
        className
      )}
    >
      {children}
    </div>
  )
  // A tabbed area; the flow's two panes carry their own ids.
  const areaOf = (area: Tabbed, children: ReactNode) =>
    cell(
      area,
      children,
      Effect.runSync(tabbedClass(area, narrow, side)),
      area === "flow" ? undefined : idOf(HOLDS[area][0]!)
    )
  return (
    <div
      ref={layout}
      data-layout="market-ocean"
      className={cn(
        "grid gap-2.5 [grid-template-areas:'strip'_'charts'_'ntabs'_'pane']",
        "min-[80rem]:min-h-(--fill)",
        // 1280 px.
        "min-[80rem]:grid-cols-[minmax(0,1.05fr)_minmax(16rem,.8fr)_minmax(0,1.7fr)_minmax(16rem,1.1fr)] min-[80rem]:grid-rows-[auto_auto_auto_minmax(12rem,1fr)] min-[80rem]:[grid-template-areas:'strip_strip_strip_strip'_'watchlistBooks_book_charts_mtabs'_'watchlistBooks_book_charts_side'_'watchlistBooks_sweeps_charts_side']",
        // 2560 px.
        "min-[160rem]:grid-cols-[minmax(0,6.6fr)_minmax(0,1.95fr)_minmax(0,5.5fr)_minmax(0,1.95fr)_minmax(0,4fr)] min-[160rem]:grid-rows-[auto_auto_minmax(12rem,1fr)] min-[160rem]:[grid-template-areas:'strip_strip_strip_strip_strip'_'watchlistBooks_flow_charts_book_map'_'watchlistBooks_flow_charts_sweeps_sonar']"
      )}
    >
      {cell("strip", panes.strip)}
      {cell("charts", panes.charts)}
      <PanelTabs
        label="Panes"
        panels={bars.narrow}
        shown={narrow}
        names={NAMES}
        id={id}
        onPanel={onPane}
        className="overflow-x-auto [grid-area:ntabs] *:flex-none min-[80rem]:hidden"
      />
      <PanelTabs
        label="Market panes"
        panels={bars.side}
        shown={side}
        names={WIDE_NAMES}
        id={id}
        onPanel={onPane}
        className="hidden [grid-area:mtabs] min-[80rem]:max-[160rem]:flex"
      />
      {areaOf("watchlistBooks", panes.watchlistBooks)}
      {areaOf("book", panes.book)}
      {areaOf("sweeps", panes.sweeps ?? <NoSweeps />)}
      {areaOf(
        "flow",
        <>
          <PanelTabs
            label="Market flow"
            panels={bars.flow}
            shown={flow}
            names={WIDE_NAMES}
            id={id}
            onPanel={onPane}
            className="max-[160rem]:hidden"
          />
          {bars.flow.map((name) => (
            <div
              key={name}
              id={idOf(name)}
              role="tabpanel"
              aria-label={WIDE_NAMES[name]}
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col *:flex-1",
                name !== flow && "hidden"
              )}
            >
              {panes[name]}
            </div>
          ))}
        </>
      )}
      {areaOf("map", panes.map)}
      {areaOf("sonar", panes.sonar)}
    </div>
  )
}
