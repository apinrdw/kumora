// Investor Harbor's side panel (spec apinrdw/kumora#733, apinrdw/kumora#790,
// "Side panel"): the focus's two bands, each with its holder moves, a stock's
// ultimate beneficial owners, its hop beyond, the custodians drawn, a custodian focus's book, and its Off list: a
// row of every node the map draws but the focus.
import { Link } from "@tanstack/react-router"
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
} from "@ui-sdk/react/tooltip"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useMemo, useState } from "react"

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
import type { CustodianBook, FocusView, MapHolder } from "@/lib/investor-harbor"
import type { MapCustodian } from "@/lib/investor-harbor-graph"
import { nodeId } from "@/lib/investor-harbor-ids"
import { dayDateLabel } from "@/lib/stock-page-display"
import { isOneWord } from "@/domain/holdings"
import type { InvestorHarborOffList } from "@/server/holdings/investor-harbor-schema"

import { Band, BandTiles, periodLabel } from "./ladder"
import { ShownMoveCell } from "./move-chip"
import { Owners } from "./owners"
import { usePanelPointing, usePoints } from "./pointing"
import { RefocusLink } from "./refocus-link"
import { Reported } from "./reported"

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
const kindLabel = (focus: FocusView) =>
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

// What the focus is, and a stock's own page.
function Heading({ focus }: { focus: FocusView }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="investor-harbor-focus" className="text-[17px] font-semibold">
        {focus.title}{" "}
        <span className="font-medium text-muted-foreground">
          {Effect.runSync(kindLabel(focus))}
        </span>
      </h2>
      {focus.kind === "stock" && (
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

// The focus's side panel, which scrolls on its own beside the map; on a phone,
// under it, the `md:` line being `PHONE`'s (phone.ts).
export function Panel({
  id,
  focus,
  day,
  month,
  beside,
  showOffList,
  onShowOffList,
  showOwners,
  onShowOwners,
}: {
  // Its focus's, by which the router restores its scroll.
  id: string
  focus: FocusView
  day: WibDate | undefined
  month: WibDate | undefined
  // Whether a map is drawn.
  beside: boolean
  showOffList: boolean
  onShowOffList: (shown: boolean) => void
  showOwners: boolean
  onShowOwners: (shown: boolean) => void
}) {
  const [tooltip] = useState(() => createTooltipController<string>())
  const pointing = usePanelPointing(tooltip)
  const nodes = useMemo(
    () => new Map(focus.graph.nodes.map((node) => [node.id, node])),
    [focus]
  )
  const ownersToggle = (
    <OwnersToggle focus={focus} shown={showOwners} onShown={onShowOwners} />
  )
  const empty =
    focus.kind === "custodian"
      ? focus.book.holders.length === 0
      : focus.bands.every(({ holders }) => holders.length === 0)
  return (
    <section
      aria-labelledby="investor-harbor-focus"
      data-scroll-restoration-id={id}
      {...pointing}
      className={cn(
        "@container flex flex-col gap-4",
        beside
          ? "bg-surface relative p-4 text-sm max-md:border-t md:overflow-y-auto md:overscroll-contain md:border-l"
          : cn(kCard, "w-full")
      )}
    >
      <Heading focus={focus} />
      {day !== undefined && month === undefined && (
        <p role="note" className="text-[13px] text-muted-foreground">
          {`No above-1% report is parsed on or before ${Effect.runSync(dayDateLabel(day))}, so the map shows the 5% band only.`}
        </p>
      )}
      {empty ? (
        <Nothing focus={focus} day={day} />
      ) : (
        <>
          {focus.kind !== "custodian" && (
            <>
              <BandTiles bands={focus.bands} focus={focus.kind} />
              {day !== undefined &&
                focus.bands.some(({ value }) => value !== undefined) && (
                  // Decision: a stake is valued at the as-of day's close, and no other
                  // (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
                  <p className="-mt-2 text-[12px] text-muted-foreground">
                    {`Values are at the close of ${Effect.runSync(dayDateLabel(day))}.`}
                  </p>
                )}
              {focus.bands.map((band) => (
                <Band
                  key={band.band}
                  band={band}
                  day={day}
                  focus={focus.kind}
                  nodes={nodes}
                />
              ))}
            </>
          )}
          {focus.kind === "custodian" && <Book book={focus.book} />}
        </>
      )}
      <Owners
        section={focus.owners}
        notes={focus.ownerNotes}
        nodes={nodes}
        toggle={ownersToggle}
      />
      <Reported focus={focus} nodes={nodes} toggle={ownersToggle} />
      {!empty && (
        <>
          {focus.kind !== "custodian" && (
            <Beyond holdings={focus.beyond} focus={focus.kind} />
          )}
          <Custodians custodians={focus.custodians} focus={focus.kind} />
        </>
      )}
      <OffList
        focus={focus}
        holders={focus.offList}
        cut={focus.offListCut}
        shown={showOffList}
        onShown={onShowOffList}
      />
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

// What the hop beyond lists, by focus: its holders' other stocks, or its
// stocks' other holders, each row the first-hop holding it hangs off and
// the far end.
const BEYOND = {
  stock: {
    title: "Its holders' other stocks",
    columns: ["Holder", "Stock", "Move", "% of listed"],
  },
  holder: {
    title: "Its stocks' other holders",
    columns: ["Stock", "Holder", "Move", "% of listed"],
  },
} as const

// The hop beyond the first, so every node the map draws has a row: each
// end a link refocusing the map on it.
function Beyond({
  holdings,
  focus,
}: {
  holdings: ReadonlyArray<MapHolder>
  focus: "stock" | "holder"
}) {
  if (holdings.length === 0) return null
  const { title, columns } = BEYOND[focus]
  return (
    <section aria-labelledby="beyond" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="beyond" className="text-[15px] font-semibold">
          {title}
        </h3>
        <p className="text-[13px] text-muted-foreground">
          A hop beyond the bands
        </p>
      </div>
      <div className="overflow-x-auto">
        <table aria-label={title} className={TABLE}>
          <Head columns={columns} />
          <tbody>
            {/* Decision: a page renders a list of stored rows through BoundedRows
                (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
            <BoundedRows rows={holdings}>
              {(holding) => (
                <BeyondRow
                  key={`${holding.code} ${holding.holder}`}
                  holding={holding}
                  focus={focus}
                />
              )}
            </BoundedRows>
          </tbody>
        </table>
      </div>
    </section>
  )
}

// A holding of the hop beyond: its far end's row, its near end's link its own.
function BeyondRow({
  holding,
  focus,
}: {
  holding: MapHolder
  focus: "stock" | "holder"
}) {
  const ends = {
    holder: Effect.runSync(nodeId("holder", holding.holder)),
    stock: Effect.runSync(nodeId("stock", holding.code)),
  }
  const points = usePoints(focus === "stock" ? ends.stock : ends.holder)
  const holderCell = (
    <RefocusLink to={{ holder: holding.holder }} points={ends.holder}>
      {holding.name}
    </RefocusLink>
  )
  const stockCell = (
    <>
      <RefocusLink to={{ stock: holding.code }} points={ends.stock}>
        {holding.code}
      </RefocusLink>
      <div className="mt-0.5 text-[12px] font-normal text-muted-foreground">
        {holding.issuerName ?? "Issuer unknown"}
      </div>
    </>
  )
  return (
    <tr {...points} className={ROW}>
      <th scope="row" className="text-left font-medium">
        {focus === "stock" ? holderCell : stockCell}
      </th>
      <td className="text-left font-medium">
        {focus === "stock" ? stockCell : holderCell}
      </td>
      <td className="text-left">
        <ShownMoveCell holder={holding} />
      </td>
      <td className="num text-right whitespace-nowrap">
        {Effect.runSync(percentOf(holding.percentageHundredths))}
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
