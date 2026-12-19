// The Investor Harbor page (spec apinrdw/kumora#733; apinrdw/kumora#734,
// #735, #736, #737, #738, #739, #893): a stock and holder search, then the
// focus's holdings as of the latest trading day, drawn as a map beside a side
// panel of its overview, or of the details of a node selected, under one bar
// of its title, the bands' dates and the search. A URL naming no focus
// opens the default stock's (`defaultFocus`). A stock focus's holdings are its holders, a
// holder focus's its stocks, and a custodian focus's book its holders and
// stocks.
import { IconArrowUpRight } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"

import { Effect } from "effect"
import { type ReactNode, useMemo, useState } from "react"

import { kFocus } from "@/components/k/styles"
import { isTyped, useDocumentKeyDown } from "@/components/search-key"
import type { FocusView, InvestorHarborView } from "@/lib/investor-harbor"
import { type Filter, onDemandOf } from "@/lib/investor-harbor-filters"
import {
  type Band,
  BAND_TITLE,
  type MapGraph,
  mapDrawn,
  type Refocus,
} from "@/lib/investor-harbor-graph"
import { plain } from "@/lib/format"
import {
  type FocusList,
  type FocusMatch,
  pickOf,
} from "@/lib/investor-harbor-search"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

import { FocusPicker } from "./focus-picker"
import { InvestorHarborGraph } from "./investor-harbor-graph"
import { makePointing, PointingContext } from "./pointing"
import { kindLabel, Panel } from "./side-panel"
import { BAND_SWATCH, Swatch } from "./swatch"
import type { FocusListState } from "./use-focus-list"
import { WIDE_PAGE, WIDE_UNDRAWN } from "./wide"

export type InvestorHarborPageProps = {
  map: InvestorHarborView
  list: FocusListState
  onRefocus: (refocus: Refocus) => void
  // The URL's filters, the Off list shown unless `offList=hide` and the
  // ultimate beneficial owners unless `owners=hide`: the legend's entries and
  // the side panel's toggles are them.
  showOffList: boolean
  onShowOffList: (shown: boolean) => void
  showOwners: boolean
  onShowOwners: (shown: boolean) => void
}

// How many holders and stocks the search lists.
const listedLine = Effect.fnUntraced(function* ({
  holders,
  stocks,
}: FocusList) {
  const held = yield* plain(holders.length)
  const of = yield* plain(stocks.length)
  return `${held} ${holders.length === 1 ? "holder" : "holders"} · ${of} ${stocks.length === 1 ? "stock" : "stocks"}`
})

const NONE: ReadonlySet<Filter> = new Set()
const CHOSEN: ReadonlyMap<Filter, boolean> = new Map()

// The focus: what a refocus changes. It is read in a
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
  useDocumentKeyDown(selected !== undefined, (event) => {
    // Also as it closes a node's tooltip.
    if (event.key === "Escape" && !Effect.runSync(isTyped(event.target)))
      setChosen(undefined)
  })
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
  ...filters
}: InvestorHarborPageProps) {
  const focus = map.focus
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
  const picker = <FocusPicker state={list} onPick={onPick} shortcut={drawn} />
  return (
    <div
      // Takes the shell's padding off (shell/app-shell.tsx).
      data-edge-to-edge={drawn ? "" : undefined}
      className={drawn ? DRAWN : UNDRAWN}
    >
      {drawn ? (
        <FocusBar map={map} focus={focus} list={list}>
          {picker}
        </FocusBar>
      ) : (
        <>
          <PageHeader map={map} list={list} />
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
      {focus !== undefined && panel !== undefined && (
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
      )}
    </div>
  )
}

// The page's title, what the search lists and the bands' dates, with no map.
function PageHeader({
  map,
  list,
}: Pick<InvestorHarborPageProps, "map" | "list">) {
  return (
    <header className="flex min-w-72 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-[22px] font-semibold tracking-tight">
            Investor Harbor
          </h1>
          {list._tag === "Ready" && (
            <p className="num text-[13px] text-muted-foreground">
              {Effect.runSync(listedLine(list.list))}
            </p>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground">
          {Effect.runSync(datesLine(map.day, map.month))}
        </p>
      </div>
    </header>
  )
}

// The one bar over the map and its side panel (spec apinrdw/kumora#893,
// "Header bar", redrawn by apinrdw/kumora#1055): the focus's code or name at
// title size with what it is, and under them the bands' as-of chips; on the
// right, grouped, the search and a stock's own page.
function FocusBar({
  map,
  focus,
  list,
  children,
}: Pick<InvestorHarborPageProps, "map" | "list"> & {
  focus: FocusView
  // The search.
  children: ReactNode
}) {
  return (
    <header className="col-span-full flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-border px-4 py-3">
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
        {/* A name too long for the row wraps, its kind under it. */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h1 className="max-w-full text-[24px] leading-8 font-bold tracking-tight wrap-break-word">
            {focus.title}
          </h1>
          <span className="text-secondary-text truncate text-[15px] font-semibold">
            {Effect.runSync(kindLabel(focus))}
          </span>
        </div>
        <AsOf map={map} focus={focus} list={list} />
      </div>
      {/* On a phone the stock page's link stays on the search's row, named
          shorter there to leave the search its placeholder. */}
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <search className="min-w-0 flex-1 sm:w-80 sm:flex-none">
          {children}
        </search>
        {focus.kind === "stock" && (
          <Link
            to="/stocks/$code"
            params={{ code: focus.code }}
            aria-label="Open stock page"
            className={cn(
              "border-strong bg-surface hover:bg-elevated inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm border px-3 text-[13px] font-medium text-foreground max-md:h-11",
              kFocus
            )}
          >
            <span className="max-md:hidden">Open stock page</span>
            <span className="md:hidden">Stock page</span>
            <IconArrowUpRight aria-hidden stroke={1.75} className="size-4" />
          </Link>
        )}
      </div>
    </header>
  )
}

// What a band's chip says: its title and its period, or that none is parsed.
const periodChip = Effect.fnUntraced(function* (
  band: Band,
  date: WibDate | undefined
) {
  const period =
    date === undefined
      ? band === "5%"
        ? "no above-5% report parsed"
        : "no above-1% report on or before it"
      : yield* band === "5%" ? dayDateLabel(date) : monthLabel(date)
  return `${BAND_TITLE[band]} · ${period}`
})

// The as-of strip: each band's period as a chip, a custodian's 5% band's
// alone, as its book has no 1% band; and how many holders and stocks the
// search lists.
// Decision: Investor Harbor shows only the latest trading day
// (apps/dashboard/docs/adr/0184-investor-harbor-shows-only-the-latest-trading-day.md)
function AsOf({
  map,
  focus,
  list,
}: Pick<InvestorHarborPageProps, "map" | "list"> & { focus: FocusView }) {
  const bands: ReadonlyArray<readonly [Band, WibDate | undefined]> =
    focus.kind === "custodian"
      ? [["5%", map.day]]
      : [
          ["5%", map.day],
          ["1%", map.month],
        ]
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <ul aria-label="As of" className="flex flex-wrap gap-1.5">
        {bands.map(([band, date]) => (
          <li
            key={band}
            className="bg-surface text-secondary-text flex h-6 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px]"
          >
            <Swatch dot={BAND_SWATCH[focus.kind][band]} className="size-3" />
            {Effect.runSync(periodChip(band, date))}
          </li>
        ))}
      </ul>
      {list._tag === "Ready" && (
        <p className="num text-[12px] text-muted-foreground">
          {Effect.runSync(listedLine(list.list))}
        </p>
      )}
    </div>
  )
}

// The page with a map: the bar, then the map beside its side panel in what
// the shell leaves of the screen, or on a phone above it: the map then takes what
// the shell's header and nav leave, less 11rem for the bar, as a phone wraps
// it. A finger on the map moves the map, so the bar is what scrolls the page.
// The `md:` line is `PHONE`'s (phone.ts). The side panel is one column
// `clamp(480px, 33vw, 720px)` wide, and two on a wide screen (wide.ts).
const DRAWN = [
  "grid grid-cols-1 grid-rows-[auto_max(12rem,calc(100svh-var(--header-h)-var(--nav-h)-11rem-var(--banner-h,0px)))_auto] md:h-[calc(100svh-var(--header-h)-var(--banner-h,0px))] md:min-h-120 md:grid-cols-[minmax(0,1fr)_clamp(480px,33vw,720px)] md:grid-rows-[auto_minmax(0,1fr)]",
  WIDE_PAGE,
].join(" ")
// And with no map drawn: a column.
const UNDRAWN = [
  "mx-auto flex w-full max-w-[1080px] flex-wrap items-center gap-x-2 gap-y-4 py-2",
  WIDE_UNDRAWN,
].join(" ")
