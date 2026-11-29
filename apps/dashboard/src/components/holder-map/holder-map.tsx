// The Holder map page (spec apinrdw/kumora#733; apinrdw/kumora#734,
// #735, #736, #737, #738, #739): a stock, holder and custodian search and
// an as-of day picker, then the focus's holdings as of one trading day,
// drawn as a map beside a side panel of two bands, each with its move, the
// custodians drawn, and its Off list, or, with no focus, the stocks with
// the most ≥1% holders. A stock focus's holdings are its holders, a holder
// focus's its stocks, and a custodian focus's book its holders and stocks.
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useState } from "react"

import { KEmptyState } from "@/components/k/empty-state"
import { kCard } from "@/components/k/styles"
import { DayPicker } from "@/components/stocks/day-picker"
import { count, plain } from "@/lib/format"
import type { FocusView, HolderMapView } from "@/lib/holder-map"
import { mapDrawn, type Refocus } from "@/lib/holder-map-graph"
import { type FocusList, pickOf } from "@/lib/holder-map-search"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { FocusPicker } from "./focus-picker"
import { HolderMapGraph } from "./holder-map-graph"
import { makePointing, PointingContext } from "./pointing"
import { RefocusLink } from "./refocus-link"
import { Panel } from "./side-panel"
import type { FocusListState } from "./use-focus-list"

export type HolderMapPageProps = {
  map: HolderMapView
  list: FocusListState
  onRefocus: (refocus: Refocus) => void
  onDay: (day: WibDate) => void
  // The URL's Off list filter: shown unless `offList=hide`.
  showOffList: boolean
  onShowOffList: (shown: boolean) => void
}

// The focus whatever the day: what a refocus changes. It is read in a
// selector (`Panel`), so it is encoded.
const focusKey = (focus: FocusView) =>
  Effect.sync(() =>
    encodeURIComponent(focus.graph.nodes.find((node) => node.focus)?.id ?? "")
  )

// The bands' dates: the 5% band's trading day and the 1% band's month.
const datesLine = Effect.fnUntraced(function* (
  day: WibDate | undefined,
  month: WibDate | undefined
) {
  const parts = [
    day === undefined
      ? "No above-5% report parsed"
      : `5% band as of ${yield* dayDateLabel(day)}`,
    month === undefined
      ? "no above-1% report on or before it"
      : `1% band from ${yield* monthLabel(month)}'s report`,
  ]
  return parts.join(" · ")
})

// How many holders and stocks the search lists.
const listedLine = Effect.fnUntraced(function* ({
  holders,
  stocks,
}: FocusList) {
  const held = yield* plain(holders.length)
  const of = yield* plain(stocks.length)
  return `${held} ${holders.length === 1 ? "holder" : "holders"} · ${of} ${stocks.length === 1 ? "stock" : "stocks"}`
})

export function HolderMapPage(props: HolderMapPageProps) {
  const [pointing] = useState(() => Effect.runSync(makePointing))
  return (
    <PointingContext value={pointing}>
      <Page {...props} />
    </PointingContext>
  )
}

function Page({
  map,
  list,
  onRefocus,
  onDay,
  showOffList,
  onShowOffList,
}: HolderMapPageProps) {
  // The node a search highlighted, on the map it was picked on.
  const [searched, setSearched] = useState<{ map: string; node: string }>()
  const focus = map.refused === undefined ? map.focus : undefined
  const graph = map.focus?.graph
  const panel = focus && Effect.runSync(focusKey(focus))
  const drawn =
    focus !== undefined &&
    Effect.runSync(mapDrawn(focus.graph.nodes, showOffList))
  return (
    <div
      data-edge-to-edge={drawn ? "" : undefined}
      className={drawn ? DRAWN : UNDRAWN}
    >
      <PageHeader map={map} list={list} onDay={onDay} drawn={drawn} />
      <search
        className={
          drawn
            ? // Over the map's top left, short of its view buttons.
              "z-10 col-start-1 row-start-2 m-3 w-[min(21rem,calc(100%-9.5rem))] self-start"
            : "w-full sm:w-80"
        }
      >
        <FocusPicker
          state={list}
          onPick={(match) => {
            const pick = Effect.runSync(
              pickOf(graph?.nodes, match, { showOffList })
            )
            if ("refocus" in pick) onRefocus(pick.refocus)
            else if (graph !== undefined)
              setSearched({ map: graph.key, node: pick.highlight })
          }}
        />
      </search>
      {drawn && (
        <div className="col-start-1 row-start-2 min-h-0 min-w-0">
          <HolderMapGraph
            focus={focus}
            showOffList={showOffList}
            onRefocus={onRefocus}
            searched={
              searched?.map === focus.graph.key ? searched.node : undefined
            }
            onClearSearched={() => setSearched(undefined)}
          />
        </div>
      )}
      {map.refused !== undefined ? (
        <Refused day={map.refused} />
      ) : focus === undefined || panel === undefined ? (
        <MostHeld map={map} />
      ) : (
        // Another focus's starts at the top: a panel of its own, by an id of
        // its own, as the router carries an id's scroll on to a new entry.
        <Panel
          key={panel}
          id={panel}
          focus={focus}
          day={map.day}
          month={map.month}
          beside={drawn}
          showOffList={showOffList}
          onShowOffList={onShowOffList}
        />
      )}
    </div>
  )
}

// The page's title, what the search lists, the bands' dates and the day picker.
function PageHeader({
  map,
  list,
  onDay,
  drawn,
}: Pick<HolderMapPageProps, "map" | "list" | "onDay"> & { drawn: boolean }) {
  const shown = map.day ?? map.refused
  return (
    <header
      className={cn(
        "flex min-w-72 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2",
        drawn && "col-span-full border-b border-border px-4 py-2.5"
      )}
    >
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[22px] font-semibold tracking-tight">
            Holder map
          </h1>
          {map.refused === undefined && list._tag === "Ready" && (
            <p className="num text-[13px] text-muted-foreground">
              {Effect.runSync(listedLine(list.list))}
            </p>
          )}
        </div>
        {map.refused === undefined && (
          <p className="text-[13px] text-muted-foreground">
            {Effect.runSync(datesLine(map.day, map.month))}
          </p>
        )}
      </div>
      {shown !== undefined && (
        <DayPicker days={map.days} day={shown} onDay={onDay} />
      )}
    </header>
  )
}

// The page with a map: the header, then the map beside its side panel in what
// the shell leaves of the screen, or on a phone above it, where the map leaves
// room to scroll the page past it.
const DRAWN =
  "grid grid-cols-1 grid-rows-[auto_max(12rem,calc(100svh-15rem-var(--banner-h,0px)))_auto] md:h-[calc(100svh-var(--header-h)-var(--banner-h,0px))] md:min-h-120 md:grid-cols-[minmax(0,1fr)_min(490px,45%)] md:grid-rows-[auto_minmax(0,1fr)]"
// And with none: a column.
const UNDRAWN =
  "mx-auto flex w-full max-w-[1080px] flex-wrap items-center gap-x-2 gap-y-4 py-2"

// A day asked for in the URL that has no above-5% report.
function Refused({ day }: { day: WibDate }) {
  return (
    <section className={cn(kCard, "w-full")}>
      <KEmptyState
        bare
        kind="no-data"
        title={`No above-5% report on ${Effect.runSync(dayDateLabel(day))}`}
        description="IDX publishes the above-5% report on trading days only, and the map is drawn as of one. Pick a day from the list."
      />
    </section>
  )
}

function MostHeld({ map }: { map: HolderMapView }) {
  const month = map.month
  return (
    <section
      aria-labelledby="most-held"
      className={cn(kCard, "flex w-full flex-col gap-3")}
    >
      <h2 id="most-held" className="text-[15px] font-semibold">
        Stocks with the most ≥1% holders
        {month && ` in ${Effect.runSync(monthLabel(month))}`}
      </h2>
      {map.mostHeld.length === 0 ? (
        <p className="text-muted-foreground">
          {map.day === undefined
            ? "No above-1% report is parsed yet."
            : `No above-1% report is parsed on or before ${Effect.runSync(dayDateLabel(map.day))}.`}{" "}
          Search a stock to start.
        </p>
      ) : (
        <ol aria-label="Most held stocks" className="flex flex-col">
          {map.mostHeld.map(({ code, issuerName, holders }) => (
            <li key={code} className="border-b border-border last:border-0">
              <RefocusLink
                to={{ stock: code }}
                className="flex items-baseline gap-3 py-1.5 text-[13px] hover:bg-muted/50 hover:no-underline"
              >
                <span className="w-14 font-semibold">{code}</span>
                <span className="flex-1 truncate text-muted-foreground">
                  {issuerName}
                </span>
                <span className="num">
                  {Effect.runSync(count(holders, "holder", "holders"))}
                </span>
              </RefocusLink>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
