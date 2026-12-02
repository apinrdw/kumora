// The Investor Harbor page (spec apinrdw/kumora#733; apinrdw/kumora#734,
// #735, #736, #737, #738, #739, #893): a stock and holder search and an as-of day
// picker, then the focus's holdings as of one trading day, drawn as a map
// beside a side panel of its overview, or of the details of a node selected,
// under one bar of its title, the day and the search; or, with no focus, the
// start page (start-page.tsx). A stock focus's holdings are its holders, a
// holder focus's its stocks, and a custodian focus's book its holders and
// stocks.
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useEffect, useMemo, useState } from "react"

import { KEmptyState } from "@/components/k/empty-state"
import { kCard } from "@/components/k/styles"
import { DayPicker } from "@/components/stocks/day-picker"
import type { FocusView, InvestorHarborView } from "@/lib/investor-harbor"
import { type Filter, onDemandOf } from "@/lib/investor-harbor-filters"
import {
  type MapGraph,
  mapDrawn,
  type Refocus,
} from "@/lib/investor-harbor-graph"
import { type FocusMatch, pickOf } from "@/lib/investor-harbor-search"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { FocusPicker } from "./focus-picker"
import { InvestorHarborGraph } from "./investor-harbor-graph"
import { makePointing, PointingContext } from "./pointing"
import { kindLabel, Panel } from "./side-panel"
import { listedLine, StartPage } from "./start-page"
import type { FocusListState } from "./use-focus-list"

export type InvestorHarborPageProps = {
  map: InvestorHarborView
  list: FocusListState
  onRefocus: (refocus: Refocus) => void
  onDay: (day: WibDate) => void
  // The URL's filters, the Off list shown unless `offList=hide` and the
  // ultimate beneficial owners unless `owners=hide`: the legend's entries and
  // the side panel's toggles are them.
  showOffList: boolean
  onShowOffList: (shown: boolean) => void
  showOwners: boolean
  onShowOwners: (shown: boolean) => void
}

const NONE: ReadonlySet<Filter> = new Set()
const CHOSEN: ReadonlyMap<Filter, boolean> = new Map()

// The focus whatever the day: what a refocus changes. It is read in a
// selector (`Panel`), so it is encoded.
const focusKey = (focus: FocusView) =>
  Effect.sync(() =>
    encodeURIComponent(
      [
        focus.graph.nodes.find((node) => node.focus)?.id ?? "",
        ...(focus.kind === "holder" && focus.of !== undefined
          ? [focus.of]
          : []),
      ].join(" of ")
    )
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

export function InvestorHarborPage(props: InvestorHarborPageProps) {
  const [pointing] = useState(() => Effect.runSync(makePointing))
  return (
    <PointingContext value={pointing}>
      <Page {...props} />
    </PointingContext>
  )
}

// What the legend hides, and how its entries hide it: those on demand
// (`onDemandOf`) until shown.
function useFilters(
  graph: MapGraph | undefined,
  {
    showOffList,
    onShowOffList,
    showOwners,
    onShowOwners,
  }: Pick<
    InvestorHarborPageProps,
    "showOffList" | "onShowOffList" | "showOwners" | "onShowOwners"
  >
) {
  // What the reader had the legend hide, or show, but the URL's. Not in the
  // URL, as a filter would be: they last until the page is left
  // (apinrdw/kumora#790, "Legend").
  const [chosen, setChosen] = useState<ReadonlyMap<Filter, boolean>>(CHOSEN)
  const onDemand = useMemo(
    () => (graph === undefined ? NONE : Effect.runSync(onDemandOf(graph))),
    [graph]
  )
  const hidden = useMemo(() => {
    const all = new Set<Filter>()
    for (const filter of onDemand)
      if (chosen.get(filter) ?? true) all.add(filter)
    for (const [filter, hide] of chosen) if (hide) all.add(filter)
    if (!showOffList) all.add("off list")
    if (!showOwners) all.add("owner")
    return all
  }, [chosen, onDemand, showOffList, showOwners])
  const onHide = (filter: Filter, hide: boolean) => {
    if (filter === "off list") return onShowOffList(!hide)
    if (filter === "owner") return onShowOwners(!hide)
    setChosen((before) => new Map(before).set(filter, hide))
  }
  return { hidden, onHide }
}

// The node a search highlighted, on the map it was picked on, and what a pick
// of the search does.
function useSearched(
  graph: MapGraph | undefined,
  hidden: ReadonlySet<Filter>,
  onRefocus: (refocus: Refocus) => void
) {
  const [searched, setSearched] = useState<{ map: string; node: string }>()
  const onPick = (match: FocusMatch) => {
    const pick = Effect.runSync(pickOf(graph, match, hidden))
    if ("refocus" in pick) onRefocus(pick.refocus)
    else if (graph !== undefined)
      setSearched({ map: graph.key, node: pick.highlight })
  }
  return {
    searched: searched?.map === graph?.key ? searched?.node : undefined,
    onPick,
    onClearSearched: () => setSearched(undefined),
  }
}

// The node selected on the focus's map, kept across a day picked while the
// map still draws it, and dropped on a refocus; and Esc, outside a field,
// selecting none.
// Decision: a click on Investor Harbor selects a node, and a refocus is asked for
// (apps/dashboard/docs/adr/0169-a-click-on-investor-harbor-selects-a-node-and-a-refocus-is-asked-for.md)
function useSelected(
  focus: FocusView | undefined,
  panel: string | undefined,
  refocus: (refocus: Refocus) => void
) {
  const [chosen, setChosen] = useState<{ map: string; node: string }>()
  // Dropped as the focus changes, so back to it opens its overview.
  if (chosen !== undefined && chosen.map !== panel) setChosen(undefined)
  const selected = focus?.graph.nodes.some(({ id }) => id === chosen?.node)
    ? chosen?.node
    : undefined
  useEffect(() => {
    if (selected === undefined) return
    const onKeyDown = (event: KeyboardEvent) => {
      // Also as it closes a node's tooltip.
      if (event.key !== "Escape") return
      const on = event.target
      if (
        on instanceof HTMLElement &&
        (on.isContentEditable || on.closest("input, textarea, select"))
      )
        return
      setChosen(undefined)
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [selected])
  return {
    selected,
    onSelect: (node: string | undefined) =>
      setChosen(
        node === undefined || panel === undefined
          ? undefined
          : { map: panel, node }
      ),
    // A refocus drops the selection at once, before the next map is read:
    // back to this one opens its overview.
    onRefocus: (to: Refocus) => {
      setChosen(undefined)
      refocus(to)
    },
  }
}

function Page({
  map,
  list,
  onRefocus: refocus,
  onDay,
  ...filters
}: InvestorHarborPageProps) {
  const focus = map.refused === undefined ? map.focus : undefined
  const panel = focus && Effect.runSync(focusKey(focus))
  const { selected, onSelect, onRefocus } = useSelected(focus, panel, refocus)
  const { hidden, onHide } = useFilters(map.focus?.graph, filters)
  const { searched, onPick, onClearSearched } = useSearched(
    map.focus?.graph,
    hidden,
    onRefocus
  )
  const drawn =
    focus !== undefined && Effect.runSync(mapDrawn(focus.graph.nodes))
  const start = map.refused === undefined && focus === undefined
  const picker = (
    <FocusPicker state={list} onPick={onPick} shortcut={drawn} large={start} />
  )
  if (start)
    return (
      <div className={START}>
        <StartPage map={map} list={list} onDay={onDay} onRefocus={onRefocus}>
          {picker}
        </StartPage>
      </div>
    )
  return (
    <div
      // Takes the shell's padding off (shell/app-shell.tsx).
      data-edge-to-edge={drawn ? "" : undefined}
      className={drawn ? DRAWN : UNDRAWN}
    >
      {drawn ? (
        <FocusBar map={map} focus={focus} list={list} onDay={onDay}>
          {picker}
        </FocusBar>
      ) : (
        <>
          <PageHeader map={map} list={list} onDay={onDay} />
          <search className="w-full sm:w-80">{picker}</search>
        </>
      )}
      {drawn && (
        <div className="min-h-0 min-w-0">
          <InvestorHarborGraph
            focus={focus}
            hidden={hidden}
            onHide={onHide}
            onRefocus={onRefocus}
            searched={searched}
            onClearSearched={onClearSearched}
            selected={selected}
            onSelect={onSelect}
          />
        </div>
      )}
      {map.refused !== undefined ? (
        <Refused day={map.refused} />
      ) : (
        focus !== undefined &&
        panel !== undefined && (
          // Another focus's starts at the top: a panel of its own, by an id of
          // its own, as the router carries an id's scroll on to a new entry.
          <Panel
            key={panel}
            id={panel}
            focus={focus}
            day={map.day}
            month={map.month}
            beside={drawn}
            selected={selected}
            onSelect={onSelect}
            onRefocus={onRefocus}
            {...filters}
          />
        )
      )}
    </div>
  )
}

// The page's title, what the search lists, the bands' dates and the day
// picker, with no map.
function PageHeader({
  map,
  list,
  onDay,
}: Pick<InvestorHarborPageProps, "map" | "list" | "onDay">) {
  const shown = map.day ?? map.refused
  return (
    <header className="flex min-w-72 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[22px] font-semibold tracking-tight">
            Investor Harbor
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

// The one bar over the map and its side panel (spec apinrdw/kumora#893,
// "Header bar"): the focus's title, the bands' dates and what the search
// lists, the day picker and the search, which no longer lies over the map.
function FocusBar({
  map,
  focus,
  list,
  onDay,
  children,
}: Pick<InvestorHarborPageProps, "map" | "list" | "onDay"> & {
  focus: FocusView
  // The search.
  children: ReactNode
}) {
  return (
    <header className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2.5">
      <div className="flex min-w-0 flex-[1_1_18rem] flex-col">
        <div className="flex min-w-0 items-baseline gap-x-2.5">
          <h1 className="truncate text-[20px] leading-7 font-bold tracking-tight">
            {focus.title}
          </h1>
          <span className="truncate text-[12px] text-muted-foreground">
            {Effect.runSync(kindLabel(focus))}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 text-[12px] text-muted-foreground">
          <p>{Effect.runSync(datesLine(map.day, map.month))}</p>
          {list._tag === "Ready" && (
            <p className="num">{Effect.runSync(listedLine(list.list))}</p>
          )}
        </div>
      </div>
      {map.day !== undefined && (
        <DayPicker days={map.days} day={map.day} onDay={onDay} />
      )}
      <search className="w-full sm:w-80">{children}</search>
    </header>
  )
}

// The page with a map: the bar, then the map beside its side panel in what
// the shell leaves of the screen, or on a phone above it: the map then takes what
// the shell's header and nav leave, less 11rem for the bar, as a phone wraps
// it. A finger on the map moves the map, so the bar is what scrolls the page.
// The `md:` line is `PHONE`'s (phone.ts). On a wide screen the side panel is
// wider, for its columns (wide.ts).
const DRAWN =
  "grid grid-cols-1 grid-rows-[auto_max(12rem,calc(100svh-var(--header-h)-var(--nav-h)-11rem-var(--banner-h,0px)))_auto] md:h-[calc(100svh-var(--header-h)-var(--banner-h,0px))] md:min-h-120 md:grid-cols-[minmax(0,1fr)_min(490px,45%)] md:grid-rows-[auto_minmax(0,1fr)] min-[150rem]:grid-cols-[minmax(0,1fr)_900px] min-[225rem]:grid-cols-[minmax(0,1fr)_1340px]"
// The start page: its sections in columns on a wide screen, not larger.
const START = "mx-auto w-full max-w-[120rem] py-2 min-[150rem]:max-w-none"
// And with no map drawn: a column.
const UNDRAWN =
  "mx-auto flex w-full max-w-[1080px] flex-wrap items-center gap-x-2 gap-y-4 py-2 min-[150rem]:max-w-none"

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
