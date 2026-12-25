// The stock page's Insider tab (spec apinrdw/kumora#1150, tickets #1151 to
// #1153): the stock's ownership changes, newest published first, a row for
// each holder a change reports, in pages with Older and Newer, filtered by
// role, a buy, a sell or a holder, with how far back they are read so far.
// A wide table where the tab is 78rem wide, below it a card for each row,
// in one to three columns.
import { IconX } from "@tabler/icons-react"
import { Link, useHydrated } from "@tanstack/react-router"
import type { StockCode } from "@workspace/relay"
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type TooltipController,
} from "@ui-sdk/react/tooltip"
import { Toggle } from "@ui-sdk/react/toggle"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useState } from "react"

import { KBadge } from "@/components/k/badge"
import { KEmptyState } from "@/components/k/empty-state"
import { BoundedRows } from "@/components/k/bounded-rows"
import { kCard, kFocus, kTooltip } from "@/components/k/styles"
import { PanelHead } from "@/components/stocks/panel-head"
import { changeText, CHANGE_TONE, direction, NONE, plain } from "@/lib/format"
import { disclosureDayName, disclosureMonthName } from "@/lib/disclosure-days"
import { dayDateLabel } from "@/lib/stock-page-display"
import { insiderFilterSearch, type StockSearch } from "@/lib/stock-search"
import {
  type InsiderFilter,
  NO_INSIDER_FILTER,
  type PageKey,
} from "@/domain/ownership-changes"
import { FIRST_DISCLOSURE_DAY } from "@/server/disclosures/disclosure-day"
import type {
  InsiderCatchUp,
  InsiderRow,
  OwnershipChangesPage,
} from "@/server/ownership-changes/stock-page"

const NOT_ADDING_UP =
  "The filing's shares or dates don't reconcile. Its figures are shown as filed."

// As filed, so a row matches the PDF a member checks it against; an
// adjusted figure would match neither the filing nor today's price.
const AS_FILED =
  "Shares and prices as filed, never adjusted for corporate actions."

const NOTES = (
  <>
    <p className="m-0">
      Ownership changes the holder reported to IDX, read from each filing: a row
      for each holder, newest published first. Insider covers directors and
      commissioners, and holders above 5% who are neither.
    </p>
    <p className="m-0">
      {AS_FILED} Net change is shares after less shares before. Average prices
      are weighted by shares, over the transactions that state a price.
    </p>
  </>
)

type Tip = TooltipController<string>

export function InsiderTab({
  code,
  page,
  admin,
  filter,
  setSearch,
}: {
  code: StockCode
  page: OwnershipChangesPage
  admin: boolean
  filter: InsiderFilter
  setSearch: (change: StockSearch) => void
}) {
  const setFilter = (change: Partial<InsiderFilter>) =>
    setSearch(Effect.runSync(insiderFilterSearch(change)))
  const [tip] = useState(() => createTooltipController<string>())
  const adminStock = admin ? code : undefined
  return (
    <section
      aria-labelledby="insider"
      className={cn(kCard, "@container flex flex-col gap-3")}
    >
      <div className="flex flex-col gap-1">
        <PanelHead
          id="insider"
          title="Insider"
          notes={NOTES}
          controls={
            <Filters
              filter={filter}
              holder={
                page.rows.find(({ holderKey }) => holderKey === filter.holder)
                  ?.holder
              }
              setFilter={setFilter}
            />
          }
        />
        <p className="text-[13px] text-muted-foreground">{AS_FILED}</p>
        {page.rows.length > 0 && <CatchUpNote catchUp={page.catchUp} />}
      </div>
      {page.rows.length === 0 ? (
        <Empty
          code={code}
          catchUp={page.catchUp}
          filtered={Object.values(filter).some((set) => set !== undefined)}
          clearFilters={() => setFilter(NO_INSIDER_FILTER)}
        />
      ) : (
        <>
          <InsiderTable rows={page.rows} tip={tip} adminStock={adminStock} />
          <ul
            aria-label="Ownership changes"
            className="grid gap-3 @min-[40rem]:grid-cols-2 @min-[60rem]:grid-cols-3 @min-[78rem]:hidden"
          >
            <BoundedRows rows={page.rows}>
              {(row) => (
                <InsiderCard
                  key={Effect.runSync(rowKey(row))}
                  row={row}
                  tip={tip}
                  adminStock={adminStock}
                />
              )}
            </BoundedRows>
          </ul>
        </>
      )}
      <Paging page={page} />
      <Tooltip controller={tip}>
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

// While the current parser version reads its way back, the list stops at
// the oldest day it read, not at the stock's first filing: said, so a short
// list isn't taken for a quiet stock.
function CatchUpNote({ catchUp }: { catchUp: InsiderCatchUp }) {
  if (catchUp.caughtUp) return null
  return (
    <p className="text-info text-[13px]">
      {catchUp.readBack === undefined
        ? "Ownership changes are still being read."
        : `Read back to ${Effect.runSync(disclosureDayName(catchUp.readBack))}; older ownership changes are still being read.`}
    </p>
  )
}

// Why the tab is empty: filters that keep no row, cleared by its button; no
// change read back to the day read so far; or none filed since the
// archive's first day.
function Empty({
  code,
  catchUp,
  filtered,
  clearFilters,
}: {
  code: StockCode
  catchUp: InsiderCatchUp
  filtered: boolean
  clearFilters: () => void
}) {
  const hydrated = useHydrated()
  if (filtered)
    return (
      <KEmptyState
        bare
        kind="no-result"
        title="No report matches these filters"
        description={`Clear them to see every ownership change read for ${code}.`}
        action={{
          label: "Clear filters",
          onClick: clearFilters,
          disabled: !hydrated,
        }}
      />
    )
  if (!catchUp.caughtUp)
    return (
      <KEmptyState
        bare
        kind="no-data"
        title={
          catchUp.readBack === undefined
            ? `No ownership changes read for ${code} yet`
            : `No ownership changes read for ${code} back to ${Effect.runSync(disclosureDayName(catchUp.readBack))}`
        }
        description="Older ownership changes are still being read."
      />
    )
  return (
    <KEmptyState
      bare
      kind="no-data"
      title={`No ownership changes filed for ${code} since ${Effect.runSync(disclosureMonthName(FIRST_DISCLOSURE_DAY))}`}
      description="No director, commissioner or holder above 5% reported a change to IDX."
    />
  )
}

const FILTERS = [
  { value: "role", label: "Directors and commissioners" },
  { value: "hasBuy", label: "Has buy" },
  { value: "hasSell", label: "Has sell" },
] as const

// The role, buy and sell toggles, and the holder's chip while a holder name
// filters the tab, named as its rows name it, else by its key.
function Filters({
  filter,
  holder,
  setFilter,
}: {
  filter: InsiderFilter
  holder: string | undefined
  setFilter: (change: Partial<InsiderFilter>) => void
}) {
  const hydrated = useHydrated()
  return (
    <>
      {filter.holder !== undefined && (
        <span className="bg-selected inline-flex h-8 items-center gap-1 rounded-sm border border-primary pl-3 text-[13px] text-foreground">
          Holder: {holder ?? filter.holder}
          <button
            type="button"
            aria-label="Clear holder filter"
            disabled={!hydrated}
            onClick={() => setFilter({ holder: undefined })}
            className={cn(
              "hover:bg-elevated inline-flex h-full cursor-pointer items-center px-2",
              kFocus
            )}
          >
            <IconX aria-hidden stroke={1.75} className="size-4" />
          </button>
        </span>
      )}
      {/* Toggles of their own, each changing only its param. */}
      <div
        role="group"
        aria-label="Filter ownership changes"
        className="border-strong inline-flex max-w-full overflow-hidden rounded-sm border p-0"
      >
        {FILTERS.map(({ value, label }) => (
          <Toggle
            key={value}
            disabled={!hydrated}
            pressed={filter[value] !== undefined}
            onPressedChange={(pressed) =>
              setFilter({
                [value]: !pressed
                  ? undefined
                  : value === "role"
                    ? "director-or-commissioner"
                    : true,
              })
            }
            className={cn(
              "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-8 cursor-pointer rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium whitespace-nowrap not-first:border-l data-pressed:text-foreground",
              kFocus,
              "focus-visible:-outline-offset-2"
            )}
          >
            {label}
          </Toggle>
        ))}
      </div>
    </>
  )
}

// The holder's name, a link to the tab filtered to its holder key.
function HolderName({ row }: { row: InsiderRow }) {
  return (
    <Link
      from="/stocks/$code"
      to="."
      search={(previous) => ({
        ...previous,
        ...Effect.runSync(insiderFilterSearch({ holder: row.holderKey })),
      })}
      resetScroll={false}
      className={cn("rounded-xs font-medium hover:underline", kFocus)}
    >
      {row.holder}
    </Link>
  )
}

const rowKey = (row: InsiderRow) =>
  Effect.succeed(`${row.disclosure} ${row.number}`)

const shares = (n: number | undefined) =>
  n === undefined ? Effect.succeed(NONE) : plain(n)

const percent = (n: number | undefined) =>
  n === undefined
    ? Effect.succeed(NONE)
    : Effect.map(plain(n, 2), (text) => `${text}%`)

const price = (n: number | undefined) =>
  n === undefined ? Effect.succeed(NONE) : plain(n, Number.isInteger(n) ? 0 : 2)

const day = (date: string | undefined) =>
  date === undefined ? Effect.succeed(NONE) : dayDateLabel(date)

// The first and last transaction days, one a line; one day once.
function TransactionDays({ row }: { row: InsiderRow }) {
  const first = Effect.runSync(day(row.firstDay))
  if (row.firstDay === undefined || row.firstDay === row.lastDay) return first
  return (
    <span className="flex flex-col">
      <span>{first} – </span>
      <span>{Effect.runSync(day(row.lastDay))}</span>
    </span>
  )
}

const ROLE = {
  "director-or-commissioner": "Director/commissioner",
  "not-stated": "Role not stated",
} as const

// The holder's tags: its role, an indirect transaction, a correction, and a
// mark when its figures don't add up.
function Tags({ row, tip }: { row: InsiderRow; tip: Tip }) {
  return (
    <span className="flex flex-wrap gap-1">
      {row.role !== "neither" && (
        <KBadge
          icon={false}
          tone={row.role === "not-stated" ? "neutral" : "info"}
        >
          {ROLE[row.role]}
        </KBadge>
      )}
      {row.indirect && <KBadge icon={false}>Indirect</KBadge>}
      {row.correction && <KBadge icon={false}>Correction</KBadge>}
      {!row.addsUp && (
        <TooltipTrigger
          controller={tip}
          payload={NOT_ADDING_UP}
          className={cn("rounded-xs", kFocus)}
        >
          <KBadge tone="warning">Not adding up</KBadge>
        </TooltipTrigger>
      )}
    </span>
  )
}

function Stake({ row, end }: { row: InsiderRow; end: boolean }) {
  return (
    <span className={cn("flex flex-col", end ? "items-end" : "items-start")}>
      <span className="num">
        {Effect.runSync(percent(row.percentBefore))} →{" "}
        {Effect.runSync(percent(row.percentAfter))}
      </span>
      <span className="num text-[12px] text-muted-foreground">
        {Effect.runSync(shares(row.sharesBefore))} →{" "}
        {Effect.runSync(shares(row.sharesAfter))}
      </span>
    </span>
  )
}

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
function NetChange({ change }: { change: number | undefined }) {
  if (change === undefined)
    return <span className="text-muted-foreground">{NONE}</span>
  return (
    <span className={cn("num", CHANGE_TONE[Effect.runSync(direction(change))])}>
      {Effect.runSync(changeText(change, (n) => plain(Math.abs(n))))}
    </span>
  )
}

// The distinct purposes, cut to the cell, the whole text on hover or focus.
function Purposes({
  purposes,
  tip,
}: {
  purposes: ReadonlyArray<string>
  tip: Tip
}) {
  if (purposes.length === 0)
    return <span className="text-muted-foreground">{NONE}</span>
  const text = purposes.join("; ")
  return (
    <TooltipTrigger
      controller={tip}
      payload={purposes.join("\n")}
      className={cn("block max-w-full truncate rounded-xs text-left", kFocus)}
    >
      {text}
    </TooltipTrigger>
  )
}

// Each file the row was read from, named by its source, then for an admin
// its disclosure in the Disclosure list: `adminStock`'s ownership changes
// published that day.
function Sources({
  row,
  adminStock,
}: {
  row: InsiderRow
  adminStock: StockCode | undefined
}) {
  return (
    <span className="flex flex-wrap gap-x-2">
      {row.sources.map(({ label, url }) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label={`${label} file of ${row.holder}, ${Effect.runSync(day(row.day))}`}
          className={cn("text-info rounded-xs", kFocus)}
        >
          {label}
        </a>
      ))}
      {adminStock !== undefined && (
        <Link
          to="/admin/disclosures/list"
          search={{
            stockCode: adminStock,
            category: "ownership-change",
            from: row.day,
            through: row.day,
          }}
          aria-label={`Disclosure of ${row.holder}, ${Effect.runSync(day(row.day))}, in the Disclosure list`}
          className={cn("text-info rounded-xs", kFocus)}
        >
          Disclosure
        </Link>
      )}
    </span>
  )
}

const COUNTS = ["buys", "sells", "others"] as const

function InsiderTable({
  rows,
  tip,
  adminStock,
}: {
  rows: ReadonlyArray<InsiderRow>
  tip: Tip
  adminStock: StockCode | undefined
}) {
  return (
    <div className="hidden overflow-x-auto @min-[78rem]:block">
      <table
        aria-label="Ownership changes"
        className="w-full text-[13px] [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-bottom"
      >
        <thead className="border-b border-border [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground">
          <tr>
            <th scope="col" className="text-left">
              Published
            </th>
            <th scope="col" className="min-w-[12rem] text-left">
              Holder
            </th>
            <th scope="col" className="text-right">
              Stake before → after
            </th>
            <th scope="col" className="text-right">
              Net change
            </th>
            <th scope="col" className="text-right">
              Buys
            </th>
            <th scope="col" className="text-right">
              Sells
            </th>
            <th scope="col" className="text-right">
              Other
            </th>
            <th scope="col" className="text-right">
              Avg buy
            </th>
            <th scope="col" className="text-right">
              Avg sell
            </th>
            <th scope="col" className="text-left">
              Transactions
            </th>
            <th scope="col" className="w-full min-w-[12rem] text-left">
              Purpose
            </th>
            <th scope="col" className="text-left">
              Source
            </th>
          </tr>
        </thead>
        <tbody>
          {/* Decision: a page renders a list of stored rows through BoundedRows
              (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
          <BoundedRows rows={rows}>
            {(row) => (
              <tr
                key={Effect.runSync(rowKey(row))}
                className="border-b border-border"
              >
                <td className="num whitespace-nowrap">
                  {Effect.runSync(day(row.day))}
                </td>
                <th scope="row" className="text-left font-normal">
                  <span className="flex flex-col items-start gap-1">
                    <HolderName row={row} />
                    <Tags row={row} tip={tip} />
                  </span>
                </th>
                <td className="text-right whitespace-nowrap">
                  <Stake row={row} end />
                </td>
                <td className="text-right whitespace-nowrap">
                  <NetChange change={row.netChange} />
                </td>
                {COUNTS.map((kind) => (
                  <td key={kind} className="num text-right">
                    {row[kind]}
                  </td>
                ))}
                <td className="num text-right">
                  {Effect.runSync(price(row.averageBuyPrice))}
                </td>
                <td className="num text-right">
                  {Effect.runSync(price(row.averageSellPrice))}
                </td>
                <td className="num whitespace-nowrap">
                  <TransactionDays row={row} />
                </td>
                {/* Width 0 with the header's full width: the purposes take
                    what the other columns leave, cut to it. */}
                <td className="max-w-0">
                  <Purposes purposes={row.purposes} tip={tip} />
                </td>
                <td>
                  <Sources row={row} adminStock={adminStock} />
                </td>
              </tr>
            )}
          </BoundedRows>
        </tbody>
      </table>
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </div>
  )
}

// A row as a card: holder and tags, stake before → after and net change,
// then the rest in two columns.
function InsiderCard({
  row,
  tip,
  adminStock,
}: {
  row: InsiderRow
  tip: Tip
  adminStock: StockCode | undefined
}) {
  return (
    <li
      aria-label={`${row.holder}, ${Effect.runSync(day(row.day))}`}
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-[13px]"
    >
      <div className="flex flex-col items-start gap-1">
        <HolderName row={row} />
        <Tags row={row} tip={tip} />
      </div>
      <div className="flex items-start justify-between gap-3">
        <Stake row={row} end={false} />
        <NetChange change={row.netChange} />
      </div>
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2">
        <Field label="Published">{Effect.runSync(day(row.day))}</Field>
        <Field label="Buys · Sells · Other">
          <span className="num">
            {row.buys} · {row.sells} · {row.others}
          </span>
        </Field>
        <Field label="Avg buy">
          <span className="num">
            {Effect.runSync(price(row.averageBuyPrice))}
          </span>
        </Field>
        <Field label="Avg sell">
          <span className="num">
            {Effect.runSync(price(row.averageSellPrice))}
          </span>
        </Field>
        <Field label="Transactions">
          <TransactionDays row={row} />
        </Field>
        <Field label="Source">
          <Sources row={row} adminStock={adminStock} />
        </Field>
        <div className="col-span-2 min-w-0">
          <Field label="Purpose">
            <Purposes purposes={row.purposes} tip={tip} />
          </Field>
        </div>
      </dl>
    </li>
  )
}

// Older and Newer, each a link to its page, the stock's other params kept.
function Paging({ page }: { page: OwnershipChangesPage }) {
  if (page.older === undefined && page.newer === undefined) return null
  return (
    <nav aria-label="Ownership change pages" className="flex justify-end gap-2">
      <PageLink to={page.newer} label="Newer" />
      <PageLink to={page.older} label="Older" />
    </nav>
  )
}

function PageLink({ to, label }: { to: PageKey | undefined; label: string }) {
  const className =
    "rounded-xs border border-border px-3 py-1 text-[13px] leading-5"
  if (to === undefined)
    return (
      <span
        aria-disabled="true"
        className={cn(className, "text-muted-foreground")}
      >
        {label}
      </span>
    )
  return (
    <Link
      from="/stocks/$code"
      to="."
      search={(previous) => ({
        ...previous,
        older: to.older,
        newer: to.newer,
      })}
      className={cn(className, "hover:bg-muted", kFocus)}
    >
      {label}
    </Link>
  )
}
