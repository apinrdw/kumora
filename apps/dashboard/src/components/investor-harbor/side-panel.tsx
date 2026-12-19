// Investor Harbor's side panel (spec apinrdw/kumora#733, apinrdw/kumora#790,
// apinrdw/kumora#893, "Side panel"): with no node selected, the focus's
// overview, its figures and holder moves first, then its two bands' ladders
// or a custodian focus's book, the custodians drawn, its Off list and a
// stock's ultimate beneficial owners, in tabs; with one, that node's details.
import { Link } from "@tanstack/react-router"
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
} from "@ui-sdk/react/tooltip"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import { KChip } from "@/components/k/chip"
import { KEmptyState } from "@/components/k/empty-state"
import { kCard, kFocus, kTooltip } from "@/components/k/styles"
import {
  MoveChip,
  offListText,
  percentOf,
} from "@/components/stocks/holder-cells"
import { count, lotsOfShares } from "@/lib/format"
import type { CustodianBook, FocusView } from "@/lib/investor-harbor"
import { nodeDetailsOf } from "@/lib/investor-harbor-details"
import type { MapCustodian, Refocus } from "@/lib/investor-harbor-graph"
import { nodeId } from "@/lib/investor-harbor-ids"
import { dayDateLabel } from "@/lib/stock-page-display"
import { useMedia } from "@/components/use-media"
import { isOneWord } from "@/domain/holdings"
import { isTyped } from "@/components/search-key"
import type { InvestorHarborOffList } from "@/server/holdings/investor-harbor-schema"

import { HolderMoves } from "./holder-moves"
import { Band, BandTiles, periodLabel } from "./ladder"
import { NodeDetailsView } from "./node-details"
import { OverviewTabs, type Tab } from "./overview-tabs"
import { Owners } from "./owners"
import { usePanelPointing, usePoints } from "./pointing"
import { RefocusLink } from "./refocus-link"
import { Reported } from "./reported"
import { WIDE_SCREEN } from "./wide"

// A holder focus, an ultimate beneficial owner's, or both's.
const holderLabel = (focus: FocusView & { readonly kind: "holder" }) =>
  Effect.succeed(
    focus.graph.nodes.some(({ focus: head, ownerOnly }) => head && ownerOnly)
      ? `Ultimate beneficial owner${focus.of === undefined ? "" : ` of ${focus.of}`}`
      : focus.reported.length > 0
        ? "Holder · ultimate beneficial owner"
        : "Holder"
  )

// What a focus's heading says it is.
export const kindLabel = (focus: FocusView) =>
  focus.kind === "holder"
    ? holderLabel(focus)
    : Effect.succeed(
        focus.kind === "stock"
          ? focus.issuerName
          : focus.broker === undefined
            ? "Custodian"
            : `Custodian · ${focus.broker}`
      )

// What the register reports say of a holder focus that nothing lists.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
const unreportedText = Effect.fnUntraced(function* ({
  key,
  of,
  title,
}: FocusView & { readonly kind: "holder" }) {
  if (of !== undefined)
    return `${of}'s newest register report by then doesn't name it as an ultimate beneficial owner. Search another stock or holder.`
  return (yield* isOneWord(key))
    ? `a register report's one-word name is matched within its own stock alone. Search for ${title} to find each stock whose report names one.`
    : "no stock's newest register report by then names it as an ultimate beneficial owner. Search another stock or holder."
})

// A focus with nothing to draw: a stock with no holders, a holder with no
// stocks, a custodian holding for no one.
const emptyText = Effect.fnUntraced(function* (
  focus: FocusView,
  day: WibDate | undefined
) {
  const on = day === undefined ? "" : ` on ${yield* dayDateLabel(day)}`
  if (focus.kind === "custodian")
    return {
      title: `Nothing held through ${focus.title}${on}`,
      description: `No securities account on the day's above-5% report is at ${focus.title}. Search a stock or holder, or pick another day.`,
    }
  const missing = `Neither the day's above-5% report nor the month's above-1% report lists ${focus.title}`
  return focus.kind === "stock"
    ? {
        title: `No holders of ${focus.title}${on}`,
        description: `${missing}. Check the code, or search another stock.`,
      }
    : {
        title: `No stocks held by ${focus.title}${on}`,
        description: `${missing}, and ${yield* unreportedText(focus)}`,
      }
})

// The focus has nothing of a band, but what a register report says of it.
const isReported = (focus: FocusView) =>
  Effect.succeed(
    focus.kind === "stock"
      ? focus.owners !== undefined
      : focus.reported.length > 0
  )

function Nothing({
  focus,
  day,
}: {
  focus: FocusView
  day: WibDate | undefined
}) {
  // The rest of the panel says what it has: an owner's stocks, or a stock's
  // owners.
  if (Effect.runSync(isReported(focus)))
    return (
      <p className="text-[13px] text-muted-foreground">
        {`No ${focus.kind === "stock" ? "holder" : "stock held"} at 1% or more${day === undefined ? "" : ` on ${Effect.runSync(dayDateLabel(day))}`}.`}
      </p>
    )
  const { title, description } = Effect.runSync(emptyText(focus, day))
  return (
    <KEmptyState bare kind="no-data" title={title} description={description} />
  )
}

// Hides the ultimate beneficial owners on the map alone, where it has some to
// hide.
function OwnersToggle({
  focus,
  shown,
  onShown,
}: {
  focus: FocusView
  shown: boolean
  onShown: (shown: boolean) => void
}) {
  if (!focus.legend.some(({ key }) => key === "owner")) return null
  return (
    <KChip selected={shown} onSelectedChange={(next) => onShown(next)}>
      Show on map
      <span className="sr-only">: ultimate beneficial owners</span>
    </KChip>
  )
}

// What the focus is, and a stock's own page with no map, whose bar
// (`FocusBar` in investor-harbor.tsx) has it beside the map.
function Heading({
  focus,
  heading,
  beside,
}: {
  focus: FocusView
  heading: Ref<HTMLHeadingElement>
  beside: boolean
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2
        id="investor-harbor-focus"
        ref={heading}
        tabIndex={-1}
        className="text-[17px] font-semibold outline-none"
      >
        {focus.title}{" "}
        <span className="font-medium text-muted-foreground">
          {Effect.runSync(kindLabel(focus))}
        </span>
      </h2>
      {focus.kind === "stock" && !beside && (
        <Link
          to="/stocks/$code"
          params={{ code: focus.code }}
          className={cn("text-info text-[13px]", kFocus)}
        >
          Open stock page
        </Link>
      )}
    </div>
  )
}

// The focus's own: its bands' ladders, or a custodian's book, or what it
// lacks.
function Own({
  focus,
  day,
  empty,
  nodes,
  onSelect,
}: {
  focus: FocusView
  day: WibDate | undefined
  empty: boolean
  nodes: ComponentProps<typeof Band>["nodes"]
  onSelect: (id: string) => void
}) {
  if (empty) return <Nothing focus={focus} day={day} />
  if (focus.kind === "custodian") return <Book book={focus.book} />
  return focus.bands.map((band) => (
    <Band
      key={band.band}
      band={band}
      focus={focus.kind}
      nodes={nodes}
      onSelect={onSelect}
    />
  ))
}

type PanelProps = {
  // Its focus's, by which the router restores its scroll.
  id: string
  focus: FocusView
  day: WibDate | undefined
  month: WibDate | undefined
  // Whether a map is drawn.
  beside: boolean
  // The node selected, whose details it shows.
  selected: string | undefined
  onSelect: (id: string | undefined) => void
  onRefocus: (refocus: Refocus) => void
  showOffList: boolean
  onShowOffList: (shown: boolean) => void
  showOwners: boolean
  onShowOwners: (shown: boolean) => void
}

const BESIDE =
  "bg-surface relative p-4 text-sm max-md:border-t md:overflow-y-auto md:overscroll-contain md:border-l"

// The focus's side panel, which scrolls on its own beside the map; on a phone,
// under it, the `md:` line being `PHONE`'s (phone.ts). With a node selected,
// its details take the overview's place, and back.
// Decision: a click on Investor Harbor selects a node, and a refocus is asked for
// (apps/dashboard/docs/adr/0169-a-click-on-investor-harbor-selects-a-node-and-a-refocus-is-asked-for.md)
export function Panel({
  id,
  focus,
  beside,
  selected,
  onSelect,
  onRefocus,
  ...overview
}: PanelProps) {
  const [tooltip] = useState(() => createTooltipController<string>())
  // The overview's tab, kept while a node's details take its place; a
  // refocus mounts another panel, at Holders.
  const [tab, setTab] = useState<Tab>("holders")
  const pointing = usePanelPointing(tooltip)
  const details = selected && Effect.runSync(nodeDetailsOf(focus, selected))
  const { section, heading, onScroll, choose } = usePanelPlace(
    details ? details.node.id : undefined,
    onSelect
  )
  const columns = beside ? COLUMNS : ""
  return (
    <section
      ref={section}
      onScroll={onScroll}
      aria-labelledby={
        details ? "investor-harbor-node" : "investor-harbor-focus"
      }
      data-scroll-restoration-id={id}
      {...pointing}
      className={cn(
        "@container flex flex-col gap-5",
        beside ? BESIDE : cn(kCard, "w-full")
      )}
    >
      {details ? (
        <NodeDetailsView
          details={details}
          focus={focus}
          heading={heading}
          columns={columns}
          onBack={() => choose(undefined)}
          onRefocus={onRefocus}
        />
      ) : (
        <Overview
          {...overview}
          focus={focus}
          heading={heading}
          beside={beside}
          columns={columns}
          tab={tab}
          onTab={setTab}
          onSelect={choose}
        />
      )}
      <Tooltip controller={tooltip}>
        <TooltipContent<string>
          sideOffset={4}
          className={cn(kTooltip, "pointer-events-none whitespace-pre-line")}
        >
          {(state) => state.payload}
        </TooltipContent>
      </Tooltip>
    </section>
  )
}

// Where the panel is as the selection changes: the details start at the
// top, and the overview comes back where it was left. A selection the panel
// made itself moves the focus to the heading that took its button's place,
// as does Esc pressed in the details, which closes them (useSelected in
// investor-harbor.tsx) and takes the focused element with them.
function usePanelPlace(
  selected: string | undefined,
  onSelect: (id: string | undefined) => void
) {
  const section = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const overviewAt = useRef(0)
  const fromPanel = useRef(false)
  // The router restores the place it first opens at.
  const opened = useRef(true)
  useLayoutEffect(() => {
    const el = section.current
    if (el && !opened.current)
      el.scrollTop = selected === undefined ? overviewAt.current : 0
    opened.current = false
    if (fromPanel.current) heading.current?.focus({ preventScroll: true })
    fromPanel.current = false
  }, [selected])
  // Heard on the panel, before the document hears it.
  useEffect(() => {
    const el = section.current
    if (!el || selected === undefined) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !Effect.runSync(isTyped(event.target)))
        fromPanel.current = true
    }
    el.addEventListener("keydown", onKeyDown)
    return () => el.removeEventListener("keydown", onKeyDown)
  }, [selected])
  return {
    section,
    heading,
    onScroll: () => {
      if (selected === undefined && section.current)
        overviewAt.current = section.current.scrollTop
    },
    choose: (id: string | undefined) => {
      fromPanel.current = true
      onSelect(id)
    },
  }
}

// Whether the focus has nothing of its own to list.
const isEmpty = (focus: FocusView) =>
  Effect.succeed(
    focus.kind === "custodian"
      ? focus.book.holders.length === 0
      : focus.bands.every(({ holders }) => holders.length === 0)
  )

type OverviewProps = Pick<
  PanelProps,
  | "focus"
  | "day"
  | "month"
  | "beside"
  | "showOffList"
  | "onShowOffList"
  | "showOwners"
  | "onShowOwners"
> & {
  heading: Ref<HTMLHeadingElement>
  columns: string
  tab: Tab
  onTab: (tab: Tab) => void
  onSelect: (id: string) => void
}

// The overview's tabs, each pane by its tab.
function usePanes({
  focus,
  day,
  onSelect,
  showOffList,
  onShowOffList,
  showOwners,
  onShowOwners,
}: Omit<
  OverviewProps,
  "heading" | "columns" | "beside" | "month" | "tab" | "onTab"
>) {
  const nodes = useMemo(
    () => new Map(focus.graph.nodes.map((node) => [node.id, node])),
    [focus]
  )
  const toggle = (
    <OwnersToggle focus={focus} shown={showOwners} onShown={onShowOwners} />
  )
  return {
    holders: (
      <Own
        focus={focus}
        day={day}
        empty={Effect.runSync(isEmpty(focus))}
        nodes={nodes}
        onSelect={onSelect}
      />
    ),
    custodians: <Custodians custodians={focus.custodians} focus={focus.kind} />,
    "off list": (
      <OffList
        focus={focus}
        holders={focus.offList}
        cut={focus.offListCut}
        shown={showOffList}
        onShown={onShowOffList}
      />
    ),
    owners: (
      <>
        <Owners
          section={focus.owners}
          notes={focus.ownerNotes}
          nodes={nodes}
          toggle={toggle}
        />
        <Reported focus={focus} nodes={nodes} toggle={toggle} />
      </>
    ),
  } satisfies Record<Tab, ReactNode>
}

// A stock's or holder's figures: its bands' tiles and the day they are
// valued at.
function Figures({
  focus,
  day,
}: {
  focus: FocusView & { readonly kind: "stock" | "holder" }
  day: WibDate | undefined
}) {
  const valued = focus.bands.some(({ value }) => value !== undefined)
  return (
    <div className="flex flex-col gap-2">
      <BandTiles bands={focus.bands} focus={focus.kind} />
      {day !== undefined && valued && (
        // Decision: a stake is valued at the as-of day's close, and no other
        // (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
        <p className="text-[12px] text-muted-foreground">
          {`Values are at the close of ${Effect.runSync(dayDateLabel(day))}.`}
        </p>
      )}
    </div>
  )
}

// The focus's overview: what it is, its figures and holder moves, then its
// holdings, custodians, Off list and owners, in tabs, or side by side on a
// wide screen.
function Overview(props: OverviewProps) {
  const { focus, day, month, heading, beside, columns, tab, onTab, onSelect } =
    props
  const wide = useMedia(WIDE_SCREEN) === true && beside
  const panes = usePanes(props)
  const own = focus.kind !== "custodian" && !Effect.runSync(isEmpty(focus))
  return (
    <>
      <Heading focus={focus} heading={heading} beside={beside} />
      {day !== undefined && month === undefined && (
        <p role="note" className="text-[13px] text-muted-foreground">
          {`No above-1% report is parsed on or before ${Effect.runSync(dayDateLabel(day))}, so the map shows the 5% band only.`}
        </p>
      )}
      {own && <Figures focus={focus} day={day} />}
      <div className={cn("flex flex-col gap-5", columns)}>
        {/* A focus whose last holding left the list has a move but no bands. */}
        {focus.kind !== "custodian" && (own || focus.moves.length > 0) && (
          <HolderMoves
            moves={focus.moves}
            focus={focus.kind}
            onSelect={onSelect}
          />
        )}
        <OverviewTabs
          focus={focus}
          panes={panes}
          tab={tab}
          onTab={onTab}
          wide={wide}
        />
      </div>
    </>
  )
}

// The panel's sections side by side on a wide screen (wide.ts): two columns
// from 2400 px, three from 3600, in rem as Tailwind orders them after its own
// breakpoints only then. Below, one column.
const COLUMNS =
  "min-[150rem]:grid min-[150rem]:grid-cols-2 min-[150rem]:items-start min-[150rem]:gap-x-10 min-[225rem]:grid-cols-3"

const TABLE =
  "w-full text-[13px] [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-top [&_tr]:border-b [&_tr]:border-border"

// A table's header row: each column's name, the first left, the rest right.
function Head({ columns }: { columns: ReadonlyArray<string> }) {
  return (
    <thead className="[&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground">
      <tr>
        {columns.map((column, at) => (
          <th
            key={column}
            scope="col"
            className={at === 0 ? "text-left" : "text-right"}
          >
            {column}
          </th>
        ))}
      </tr>
    </thead>
  )
}

// A custodian focus's book: the holders it holds for, each with its stocks
// through it, then those stocks, each with the shares held through it.
function Book({ book }: { book: CustodianBook }) {
  return (
    <>
      <section aria-labelledby="book-holders" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="book-holders" className="text-[15px] font-semibold">
            Holders through it
          </h3>
          <p className="text-[13px] text-muted-foreground">
            {Effect.runSync(count(book.holders.length, "holder", "holders"))}{" "}
            above 5%
          </p>
        </div>
        <div className="overflow-x-auto">
          <table aria-label="Holders through it" className={TABLE}>
            <Head columns={["Holder", "Stocks", "Lots through it"]} />
            <tbody>
              {/* Decision: a page renders a list of stored rows through BoundedRows
                  (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
              <BoundedRows rows={book.holders}>
                {(holder) => <BookHolder key={holder.key} holder={holder} />}
              </BoundedRows>
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby="book-stocks" className="flex flex-col gap-2">
        <h3 id="book-stocks" className="text-[15px] font-semibold">
          Stocks through it
        </h3>
        <div className="overflow-x-auto">
          <table aria-label="Stocks through it" className={TABLE}>
            <Head columns={["Stock", "Holders", "Lots through it"]} />
            <tbody>
              {/* Decision: a page renders a list of stored rows through BoundedRows
                  (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
              <BoundedRows rows={book.stocks}>
                {(stock) => <BookStock key={stock.code} stock={stock} />}
              </BoundedRows>
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

const ROW = "data-on:bg-selected hover:bg-muted/50"

function BookHolder({ holder }: { holder: CustodianBook["holders"][number] }) {
  const points = usePoints(Effect.runSync(nodeId("holder", holder.key)))
  return (
    <tr {...points} className={ROW}>
      <th scope="row" className="text-left font-medium">
        <RefocusLink to={{ holder: holder.key }}>{holder.name}</RefocusLink>
      </th>
      <td className="text-right">
        <span className="flex flex-wrap justify-end gap-x-2">
          {holder.stocks.map((code) => (
            <RefocusLink
              key={code}
              to={{ stock: code }}
              points={Effect.runSync(nodeId("stock", code))}
            >
              {code}
            </RefocusLink>
          ))}
        </span>
      </td>
      <td className="num text-right whitespace-nowrap">
        {Effect.runSync(lotsOfShares(holder.shares))}
      </td>
    </tr>
  )
}

function BookStock({ stock }: { stock: CustodianBook["stocks"][number] }) {
  const points = usePoints(Effect.runSync(nodeId("stock", stock.code)))
  return (
    <tr {...points} className={ROW}>
      <th scope="row" className="text-left font-normal">
        <div className="font-medium">
          <RefocusLink to={{ stock: stock.code }}>{stock.code}</RefocusLink>
        </div>
        <div className="mt-0.5 text-[12px] text-muted-foreground">
          {stock.issuerName ?? "Issuer unknown"}
        </div>
      </th>
      <td className="num text-right">{stock.holders}</td>
      <td className="num text-right whitespace-nowrap">
        {Effect.runSync(lotsOfShares(stock.shares))}
      </td>
    </tr>
  )
}

// The custodians the map draws.
function Custodians({
  custodians,
  focus,
}: {
  custodians: ReadonlyArray<MapCustodian>
  focus: FocusView["kind"]
}) {
  if (custodians.length === 0) return null
  const title = focus === "custodian" ? "Other custodians" : "Custodians"
  return (
    <section aria-labelledby="custodians" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="custodians" className="text-[15px] font-semibold">
          {title}
        </h3>
        <p className="text-[13px] text-muted-foreground">
          Of the above-5% holders' securities accounts
        </p>
      </div>
      <div className="overflow-x-auto">
        <table aria-label={title} className={TABLE}>
          <Head columns={["Custodian", "Holders", "Lots"]} />
          <tbody>
            {/* Decision: a page renders a list of stored rows through BoundedRows
                (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
            <BoundedRows rows={custodians}>
              {(custodian) => (
                <CustodianRow key={custodian.id} custodian={custodian} />
              )}
            </BoundedRows>
          </tbody>
        </table>
      </div>
    </section>
  )
}

function CustodianRow({ custodian }: { custodian: MapCustodian }) {
  const points = usePoints(Effect.runSync(nodeId("custodian", custodian.id)))
  return (
    <tr {...points} className={ROW}>
      <th scope="row" className="text-left font-normal">
        <div className="font-medium">{custodian.name}</div>
        <div className="mt-0.5 text-[12px] text-muted-foreground">
          {custodian.broker ?? "No broker code"}
        </div>
      </th>
      <td className="num text-right">{custodian.holders}</td>
      <td className="num text-right whitespace-nowrap">
        {Effect.runSync(lotsOfShares(custodian.shares))}
      </td>
    </tr>
  )
}

// The focus's earlier holdings, each with the period it left its list,
// hidden by the toggle; a note when older ones were left out. Cut to none
// (ADR 0133), it has no toggle and keeps the note.
function OffList({
  focus,
  holders,
  cut,
  shown,
  onShown,
}: {
  focus: FocusView
  holders: ReadonlyArray<InvestorHarborOffList>
  cut: boolean
  shown: boolean
  onShown: (shown: boolean) => void
}) {
  const listed = holders.length > 0
  if (!listed && !cut) return null
  return (
    <section aria-labelledby="off-list" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="off-list" className="text-[15px] font-semibold">
          Off list
        </h3>
        {listed && (
          <KChip
            selected={shown}
            onSelectedChange={onShown}
            count={holders.length}
          >
            Show Off list
          </KChip>
        )}
      </div>
      {cut && (shown || !listed) && (
        <p role="note" className="text-[13px] text-muted-foreground">
          {listed
            ? "Only the latest to leave are listed."
            : "The latest to leave are too many to list."}{" "}
          Older ones are left out.
        </p>
      )}
      {shown && listed && (
        <ul
          aria-label={OFF_LIST_LABEL[focus.kind]}
          className="flex flex-col text-[13px]"
        >
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={holders}>
            {(holder) => (
              <OffListRow
                key={`${holder.code} ${holder.holder}`}
                holder={holder}
                focus={focus.kind}
              />
            )}
          </BoundedRows>
        </ul>
      )}
    </section>
  )
}

// What a focus's Off list lists: a stock's earlier holders, a holder's
// earlier stocks, a custodian's earlier holdings through it.
const OFF_LIST_LABEL: Record<FocusView["kind"], string> = {
  stock: "Off list holders",
  holder: "Off list stocks",
  custodian: "Off list holdings",
}

function OffListRow({
  holder,
  focus,
}: {
  holder: InvestorHarborOffList
  focus: FocusView["kind"]
}) {
  const since = Effect.runSync(periodLabel(holder.band, holder.since))
  const points = usePoints(
    Effect.runSync(
      focus === "holder"
        ? nodeId("stock", holder.code)
        : nodeId("holder", holder.holder)
    )
  )
  return (
    <li
      {...points}
      className="data-on:bg-selected flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-1.5 text-muted-foreground opacity-80 last:border-0 hover:bg-muted/50"
    >
      <span className="font-medium">
        {focus !== "holder" && (
          <RefocusLink to={{ holder: holder.holder }}>
            {holder.name}
          </RefocusLink>
        )}
        {focus === "custodian" && " in "}
        {focus !== "stock" && (
          <RefocusLink to={{ stock: holder.code }}>{holder.code}</RefocusLink>
        )}
      </span>
      <span className="flex items-baseline gap-2">
        <span className="num">
          {Effect.runSync(percentOf(holder.percentageHundredths))} last
        </span>
        <MoveChip
          move="off list"
          since={since}
          offListTip={Effect.runSync(
            offListText(holder.band === "5%" ? "daily" : "monthly")
          )}
        />
      </span>
    </li>
  )
}
