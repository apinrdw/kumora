// The stock page's Insider tab (spec apinrdw/kumora#1150, tickets #1151 to
// #1153): the stock's ownership changes, a row for each holder a change
// reports, and the KSEI moves none of them accounts for (apinrdw/kumora#1173),
// newest first, in pages with Older and Newer, filtered by source, role, a buy,
// a sell, a holder or a broker, with how far back the changes are read so far. A row
// KSEI's record agrees with links to it and names its brokers
// (apinrdw/kumora#1172); its other brokers are inferred from running trades
// (apinrdw/kumora#1179). A wide table where the tab is 63rem wide, as on a
// 1366 px screen, below it a card for each row, in one or two columns.
import { IconX } from "@tabler/icons-react"
import { Link, useHydrated } from "@tanstack/react-router"
import {
  type BrokerCode,
  SHARES_PER_LOT,
  type StockCode,
  WibDate,
} from "@workspace/relay"
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip"
import { Toggle } from "@ui-sdk/react/toggle"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useMemo, useState } from "react"

import { KBadge } from "@/components/k/badge"
import { KIconButton } from "@/components/k/button"
import { type KColumn, KDataTable } from "@/components/k/data-table"
import { KEmptyState } from "@/components/k/empty-state"
import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSelect } from "@/components/k/select"
import { BoundedRows } from "@/components/k/bounded-rows"
import { kCard, kFocus, kTooltip } from "@/components/k/styles"
import {
  lotsChangeSize,
  MoveChip,
  offListText,
  THRESHOLDS,
} from "@/components/stocks/holder-cells"
import {
  BuiltDays,
  FiledRowBrokers,
  KseiBrokers,
} from "@/components/stocks/insider-brokers"
import { day, PLAIN_TRIGGER, type Tip } from "@/components/stocks/insider-cells"
import {
  CardTransactions,
  OpenedRows,
  Transactions,
  TransactionsToggle,
  useIsOpened,
} from "@/components/stocks/insider-transactions"
import {
  type ReadTrades,
  TradesDialog,
} from "@/components/stocks/insider-trades"
import { PanelHead } from "@/components/stocks/panel-head"
import {
  changeText,
  CHANGE_TONE,
  direction,
  lotsOfShares,
  NONE,
  plain,
} from "@/lib/format"
import type { BuiltSpan } from "@/lib/inventory-view"
import { disclosureDayName, disclosureMonthName } from "@/lib/disclosure-days"
import { notAddingUpText, notCounted } from "@/lib/left-out-text"
import {
  insiderFilterSearch,
  type StockSearch,
  tabSearch,
} from "@/lib/stock-search"
import { MOST_LAG } from "@/domain/most-lag"
import {
  type InsiderFilter,
  NO_INSIDER_FILTER,
  type PageKey,
  reportKey,
} from "@/domain/ownership-changes"
import { FIRST_DISCLOSURE_DAY } from "@/server/disclosures/disclosure-day"
import type {
  FiledTabRow,
  InsiderTabPage,
  InsiderTabRow,
} from "@/server/ownership-changes/insider-tab"
import type { KseiMoveRow } from "@/server/ownership-changes/ksei-moves"
import type { InsiderCatchUp } from "@/server/ownership-changes/stock-page"

// As filed, so a row matches the PDF a member checks it against, or as KSEI
// lists them, so it matches Daily holders; an adjusted figure would match
// neither, nor today's price.
const AS_FILED =
  "Lots and prices as filed, a KSEI move's lots as KSEI lists them, never adjusted for corporate actions."

// The first day of KSEI's record the dashboard keeps.
const FIRST_KSEI_DAY = WibDate.make("2023-12-06")
const KSEI_COVERS = `KSEI moves start on ${Effect.runSync(disclosureDayName(FIRST_KSEI_DAY))} and cover only holders above ${THRESHOLDS.daily}.`

// What the list's rows are, as its parts are named to a screen reader.
const ROWS = "ownership changes and KSEI moves"

// A side of a stake KSEI doesn't list.
const BELOW = `below ${THRESHOLDS.daily}`

const NOTES = (
  <>
    <p className="m-0">
      Ownership changes the holder reported to IDX, read from each disclosure,
      and KSEI moves, in one list, newest first: an ownership change by the day
      it was published, a row for each holder, and a KSEI move by its trading
      day. Insider covers directors and commissioners, and holders above 5% who
      are neither. One still waiting to be read, or whose figures couldn't be
      read, isn't listed.
    </p>
    <p className="m-0">
      {AS_FILED} A lot is {SHARES_PER_LOT} shares: hover over a row&apos;s lots,
      or focus on them, for the exact shares. Net change is lots after less lots
      before. Average prices are weighted by lots, over the transactions that
      state a price.
    </p>
    <p className="m-0">
      A row with a KSEI link agrees with KSEI&apos;s daily record of holders
      above 5%, in shares and to within {MOST_LAG} trading days. The link opens
      the stock&apos;s Daily holders on that day. A move in that record no
      ownership change read so far accounts for is a row of its own, a KSEI
      move, tagged Up, Down, New or Off list. KSEI states no price, purpose,
      transactions or role, and doesn&apos;t list a holder {BELOW}: New and Off
      list have no net change. A KSEI move is tagged as a director&apos;s or
      commissioner&apos;s when the holder&apos;s newest ownership change for
      this stock says so. Transfers and stock splits are left out.
    </p>
    <p className="m-0">
      A row net buying left something out of says so, with the reason, whatever
      its age, though net buying covers only the last year. A row it
      couldn&apos;t read says nothing.
    </p>
    <p className="m-0">
      An ownership change&apos;s row opens to its transactions, each as filed
      and in the order filed, with the broker of each buy and sell. The button
      beside a ~ broker lists the running trades behind it.
    </p>
    <p className="m-0">
      Brokers lists a row&apos;s brokers, most lots first. A plain one is where
      KSEI&apos;s record shows the shares moved; Custodian is a bank or other
      custodian that isn&apos;t an exchange member. One with a ~ is matched from
      running trades and can be wrong: it alone traded what was filed that day,
      or two trading days earlier where that fits exactly, as some ownership
      changes state the settlement day. &quot;3 of 5 days&quot; says how many of
      the row&apos;s days have a broker, a day with both buys and sells counting
      as two. Where KSEI&apos;s record names several brokers for a row but not
      each day&apos;s, only the row lists them, and those days count. A ~ broker
      that isn&apos;t one of them is left out there, unless KSEI&apos;s record
      leaves the broker open, as a Custodian does. Where two ownership changes
      each add up to the same moves in KSEI&apos;s record, it names no
      day&apos;s broker, and those days go by running trades alone.
    </p>
    <p className="m-0">
      The broker filter offers every broker code found for the stock, and keeps
      the rows that list the one picked, with their other brokers.
    </p>
    <p className="m-0">
      Where no broker is named: Several possible, the running trades and
      KSEI&apos;s record don&apos;t point to one alone; No match, none fits; No
      broker data, the day&apos;s broker codes aren&apos;t held; Not matched
      yet, a run each evening still has to reach it. None named: the row&apos;s
      days differ in why.
    </p>
    <p className="m-0">
      A broker code opens Broker inventory with that broker plotted, from a
      month before its first day on the row or transaction to a month after its
      last, as far as the built days and the longest range go. The day is the
      one its trades were matched on.
    </p>
  </>
)

// Where the tab is wide enough for the table's 62.75rem, as beside the
// Shell's sidebar on a 1366 px screen; a card for each row below.
const WIDE = "@min-[63rem]:block"
const NARROW = "@min-[63rem]:hidden"

export function InsiderTab({
  code,
  page,
  built,
  admin,
  filter,
  holder,
  setSearch,
  readTrades,
}: {
  code: StockCode
  page: InsiderTabPage
  // The days Broker inventory can show.
  built: BuiltSpan
  admin: boolean
  filter: InsiderFilter
  // The filtered holder's name.
  holder: string | undefined
  setSearch: (change: StockSearch) => void
  readTrades: ReadTrades
}) {
  const setFilter = (change: Partial<InsiderFilter>) =>
    setSearch(Effect.runSync(insiderFilterSearch(change)))
  const [tip] = useState(() => createTooltipController<string>())
  const adminStock = admin ? code : undefined
  const empty = page.rows.length === 0
  const filtered = Object.values(filter).some((set) => set !== undefined)
  // An empty page has a newer one only where a page key opened it.
  const keyedEmpty = empty && page.newer !== undefined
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
              holder={holder}
              brokers={page.brokers}
              setFilter={setFilter}
            />
          }
        />
        <p className="text-[13px] text-muted-foreground">
          {AS_FILED} {KSEI_COVERS}
        </p>
        {(!empty || keyedEmpty || filtered) && (
          <CatchUpNote catchUp={page.catchUp} />
        )}
      </div>
      {keyedEmpty ? (
        <EmptyKeyedPage openNewest={() => setFilter({})} />
      ) : empty ? (
        <Empty
          code={code}
          catchUp={page.catchUp}
          filtered={filtered}
          source={filter.source}
          clearFilters={() => setFilter(NO_INSIDER_FILTER)}
        />
      ) : (
        <BuiltDays value={built}>
          <TradesDialog code={code} read={readTrades}>
            <OpenedRows>
              <InsiderTable
                rows={page.rows}
                tip={tip}
                adminStock={adminStock}
              />
              <ul
                aria-label={ROWS}
                // An open card leaves the one beside it its own height.
                className={cn(
                  "grid gap-3 has-aria-expanded:items-start @min-[40rem]:grid-cols-2",
                  NARROW
                )}
              >
                {/* Decision: a page renders a list of stored rows through BoundedRows
                    (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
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
            </OpenedRows>
          </TradesDialog>
        </BuiltDays>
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

// While the current parser version reads its way back, the list's ownership
// changes stop at the oldest day it read, not at the stock's first change:
// said, so a short list isn't taken for a quiet stock. An empty unfiltered
// list says it itself.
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

// A page key names a place, and nothing the filters keep may be past it: a
// KSEI move that was folds into an ownership change's row, on another page. It
// says nothing of the rest of the list, whose ownership changes weren't read.
function EmptyKeyedPage({ openNewest }: { openNewest: () => void }) {
  const hydrated = useHydrated()
  return (
    <KEmptyState
      bare
      kind="no-data"
      title="Nothing on this page"
      description="The list has no row where this link opens. The newest page shows the list from its top."
      action={{
        label: "Newest page",
        onClick: openNewest,
        disabled: !hydrated,
      }}
    />
  )
}

const NO_KSEI_MOVE = `There is no KSEI move since ${Effect.runSync(disclosureDayName(FIRST_KSEI_DAY))} either.`

// What each source's rows are called where the filters keep none.
const NONE_MATCHES = {
  all: "No ownership change or KSEI move matches these filters",
  filed: "No ownership change matches these filters",
  ksei: "No KSEI move matches these filters",
} as const

// Why the newest page is empty: filters that keep no row, cleared by its
// button; no change read back to the day read so far; or none read since the
// archive's first day, where one that failed to parse isn't told apart.
// Unfiltered, there is no KSEI move either: an ownership change that accounts
// for one is a row.
function Empty({
  code,
  catchUp,
  filtered,
  source,
  clearFilters,
}: {
  code: StockCode
  catchUp: InsiderCatchUp
  filtered: boolean
  source: InsiderFilter["source"]
  clearFilters: () => void
}) {
  const hydrated = useHydrated()
  if (filtered)
    return (
      <KEmptyState
        bare
        kind="no-result"
        title={NONE_MATCHES[source ?? "all"]}
        description={`Clear them to see every ownership change and KSEI move read for ${code}.`}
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
        description={`Older ownership changes are still being read. ${NO_KSEI_MOVE}`}
      />
    )
  return (
    <KEmptyState
      bare
      kind="no-data"
      title={`No ownership changes read for ${code} since ${Effect.runSync(disclosureMonthName(FIRST_DISCLOSURE_DAY))}`}
      description={`An ownership change whose figures couldn't be read isn't listed. ${NO_KSEI_MOVE}`}
    />
  )
}

const SOURCES = [
  { value: "all", label: "All" },
  { value: "filed", label: "Filed" },
  { value: "ksei", label: "KSEI" },
] as const

const FILTERS = [
  { value: "role", label: "Directors and commissioners" },
  { value: "hasBuy", label: "Has buy" },
  { value: "hasSell", label: "Has sell" },
] as const

// What a holder or a broker filters the tab to, and the button that clears it.
function FilterChip({
  name,
  value,
  onClear,
}: {
  name: "Holder" | "Broker"
  value: string | undefined
  onClear: () => void
}) {
  const hydrated = useHydrated()
  return (
    <span className="bg-selected inline-flex h-8 items-center gap-1 rounded-sm border border-primary pl-3 text-[13px] text-foreground">
      {name}: {value}
      <KIconButton
        icon={IconX}
        label={`Clear ${name.toLowerCase()} filter`}
        tooltip={false}
        size="sm"
        disabled={!hydrated}
        onClick={onClear}
        className="h-full rounded-none"
      />
    </span>
  )
}

const ALL_BROKERS = "all"

// The brokers found for the stock to pick one from; none to show where none
// is found.
function BrokerSelect({
  brokers,
  picked,
  onPick,
}: {
  brokers: ReadonlyArray<BrokerCode>
  picked: BrokerCode | undefined
  onPick: (broker: BrokerCode | undefined) => void
}) {
  const hydrated = useHydrated()
  if (brokers.length === 0 && picked === undefined) return null
  return (
    <KSelect<BrokerCode | typeof ALL_BROKERS>
      label="Broker"
      hideLabel
      size="xs"
      disabled={!hydrated}
      options={[
        { value: ALL_BROKERS, label: "All brokers" },
        ...brokers.map((broker) => ({ value: broker, label: broker })),
      ]}
      value={picked ?? ALL_BROKERS}
      // One from a link that is found on no row.
      placeholder={picked}
      onValueChange={(value) =>
        onPick(value === ALL_BROKERS ? undefined : value)
      }
      triggerClassName="w-32"
    />
  )
}

// The source, the broker, the role, buy and sell toggles, and a chip each for
// the holder and the broker that filter the tab, the holder named as the Net
// buying table names it.
function Filters({
  filter,
  holder,
  brokers,
  setFilter,
}: {
  filter: InsiderFilter
  holder: string | undefined
  brokers: ReadonlyArray<BrokerCode>
  setFilter: (change: Partial<InsiderFilter>) => void
}) {
  const hydrated = useHydrated()
  return (
    <>
      {filter.holder !== undefined && (
        <FilterChip
          name="Holder"
          value={holder}
          onClear={() => setFilter({ holder: undefined })}
        />
      )}
      {filter.broker !== undefined && (
        <FilterChip
          name="Broker"
          value={filter.broker}
          onClear={() => setFilter({ broker: undefined })}
        />
      )}
      <div className="text-[13px]">
        <KSegmentedControl
          label="Source"
          disabled={!hydrated}
          options={SOURCES}
          value={filter.source ?? "all"}
          onPick={(source) =>
            setFilter({ source: source === "all" ? undefined : source })
          }
        />
      </div>
      <BrokerSelect
        brokers={brokers}
        picked={filter.broker}
        onPick={(broker) => setFilter({ broker })}
      />
      {/* Toggles of their own, each changing only its param. */}
      <div
        role="group"
        aria-label={`Filter ${ROWS}`}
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
              "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-auto min-h-8 min-w-0 shrink cursor-pointer rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium whitespace-normal not-first:border-l data-pressed:text-foreground",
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
function HolderName({ row }: { row: InsiderTabRow }) {
  if (row.holderKey === undefined)
    return <span className="font-medium">{row.holder}</span>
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

// A row as a cell reads it: what only a filed row states is absent from a
// KSEI move.
type ListRow = InsiderTabRow & Partial<Omit<FiledTabRow, keyof KseiMoveRow>>

const rowKey = (row: InsiderTabRow) =>
  row.kind === "ksei"
    ? Effect.succeed(row.key)
    : reportKey(row.disclosure, row.number)

// The row's shares before → after, each drawn by `size`, and their unit;
// undefined when neither is stated.
const beforeAfter = Effect.fnUntraced(function* (
  { sharesBefore, sharesAfter }: InsiderTabRow,
  size: (shares: number) => Effect.Effect<string>,
  unit: string
) {
  if (sharesBefore === undefined && sharesAfter === undefined) return undefined
  const [before, after] = yield* Effect.forEach(
    [sharesBefore, sharesAfter],
    (n) => (n === undefined ? Effect.succeed(NONE) : size(n))
  )
  return `${before} → ${after} ${unit}`
})

// The exact shares behind a row's lots, to check against its PDF or the
// stock's Daily holders.
const exactShares = Effect.fnUntraced(function* (row: InsiderTabRow) {
  const held = yield* beforeAfter(
    row,
    plain,
    row.kind === "ksei" ? "shares in KSEI's record" : "shares as filed"
  )
  if (row.netChange === undefined) return held
  const change = yield* changeText(row.netChange, (n) => plain(Math.abs(n)))
  return [held ?? [], `Net change ${change} shares`].flat().join("\n")
})

const percent = (n: number | undefined, unstated: string) =>
  n === undefined
    ? Effect.succeed(unstated)
    : Effect.map(plain(n, 2), (text) => `${text}%`)

const price = (n: number | undefined) =>
  n === undefined ? Effect.succeed(NONE) : plain(n, Number.isInteger(n) ? 0 : 2)

// The first and last transaction days, one a line; one day once.
function TransactionDays({ row }: { row: ListRow }) {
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

const KSEI_ROLE =
  "Role as stated in the holder's newest ownership change for this stock. KSEI's record states none."

// What net buying counted of the row, where that needs saying: its figures
// don't add up, one badge that says too whether its shares count, or
// something of it was left out, with the reason beside the badge.
function CountedTag({ row, tip }: { row: FiledTabRow; tip: Tip }) {
  const { addsUp, counting, buys, sells, others } = row
  const transactions = buys + sells + others
  if (!addsUp)
    return (
      <TooltipTrigger
        controller={tip}
        payload={Effect.runSync(notAddingUpText(counting, transactions))}
        className={PLAIN_TRIGGER}
      >
        <KBadge tone="warning">Not adding up</KBadge>
      </TooltipTrigger>
    )
  const left = counting && Effect.runSync(notCounted(counting, transactions))
  if (left === undefined) return null
  return (
    <TooltipTrigger
      controller={tip}
      payload={left.detail}
      className={cn(
        PLAIN_TRIGGER,
        "inline-flex flex-wrap items-center justify-start gap-x-1 gap-y-0 text-left whitespace-normal"
      )}
    >
      <KBadge icon={false}>{left.label}</KBadge>{" "}
      <span className="text-[12px] leading-[18px] text-muted-foreground">
        {left.reasons}
      </span>
    </TooltipTrigger>
  )
}

// The holder's tags: a KSEI move's kind and, for a director or commissioner,
// the role with where it comes from; or a filed row's role, an indirect
// transaction, a correction, and what net buying counted of it.
function Tags({ row, tip }: { row: InsiderTabRow; tip: Tip }) {
  if (row.kind === "ksei")
    return (
      <span className="flex flex-wrap items-center gap-1">
        <MoveChip
          move={row.move}
          since={undefined}
          offListTip={Effect.runSync(offListText("daily"))}
        />
        {row.role === "director-or-commissioner" && (
          <TooltipTrigger
            controller={tip}
            payload={KSEI_ROLE}
            className={PLAIN_TRIGGER}
          >
            <KBadge icon={false} tone="info">
              {ROLE[row.role]}
            </KBadge>
          </TooltipTrigger>
        )}
      </span>
    )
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
      <CountedTag row={row} tip={tip} />
    </span>
  )
}

function Stake({ row, end }: { row: InsiderTabRow; end: boolean }) {
  const unstated = row.kind === "ksei" ? BELOW : NONE
  return (
    <span className={cn("flex flex-col", end ? "items-end" : "items-start")}>
      <span className="num">
        {Effect.runSync(percent(row.percentBefore, unstated))} →{" "}
        {Effect.runSync(percent(row.percentAfter, unstated))}
      </span>
      <span className="num text-[12px] text-muted-foreground">
        {Effect.runSync(beforeAfter(row, lotsOfShares, "lots")) ??
          `${NONE} → ${NONE}`}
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
    <span
      className={cn(
        "num shrink-0",
        CHANGE_TONE[Effect.runSync(direction(change))]
      )}
    >
      {Effect.runSync(changeText(change, lotsChangeSize))} lots
    </span>
  )
}

// The stake before → after and the net change. One trigger holds them all,
// so a page of 50 rows gains one tab stop a row, not three.
function Holding({
  row,
  tip,
  end,
  className,
}: {
  row: InsiderTabRow
  tip: Tip
  end: boolean
  className: string
}) {
  const figures = (
    <>
      <Stake row={row} end={end} />
      <NetChange change={row.netChange} />
    </>
  )
  const exact = Effect.runSync(exactShares(row))
  if (exact === undefined) return <span className={className}>{figures}</span>
  return (
    <TooltipTrigger
      controller={tip}
      payload={exact}
      className={cn(PLAIN_TRIGGER, className)}
    >
      {figures}
    </TooltipTrigger>
  )
}

// How many buys, sells and other transactions the row sums.
function TransactionCounts({ row }: { row: ListRow }) {
  if (row.kind === "ksei")
    return <span className="text-muted-foreground">{NONE}</span>
  return (
    <span className="num">
      {row.buys} · {row.sells} · {row.others}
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
      className={cn(PLAIN_TRIGGER, "block max-w-full truncate text-left")}
    >
      {text}
    </TooltipTrigger>
  )
}

// A KSEI move's brokers, in its record's order, none where the report left the
// account out; or a filed row's.
function Brokers({ row, tip }: { row: ListRow; tip: Tip }) {
  if (row.kind === "filed")
    return <FiledRowBrokers brokers={row.brokers} tip={tip} />
  if (row.ksei.brokers.length === 0)
    return <span className="text-muted-foreground">{NONE}</span>
  return <KseiBrokers brokers={row.ksei.brokers} on={row.ksei.day} tip={tip} />
}

// Each file the row was read from, named by its source, then the stock's
// Daily holders on the day of KSEI's record that agrees, then for an admin
// its disclosure in the Disclosure list: `adminStock`'s ownership changes
// published that day.
function Sources({
  row,
  adminStock,
}: {
  row: ListRow
  adminStock: StockCode | undefined
}) {
  return (
    <span className="flex flex-wrap gap-x-2">
      {row.sources?.map(({ label, url }) => (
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
      {row.ksei !== undefined && (
        <Link
          from="/stocks/$code"
          to="."
          search={{
            ...Effect.runSync(tabSearch("holdings")),
            holdersDay: row.ksei.day,
          }}
          hash="daily-holders"
          aria-label={`KSEI's record of ${row.holder}, ${Effect.runSync(day(row.ksei.day))}`}
          className={cn("text-info rounded-xs", kFocus)}
        >
          KSEI
        </Link>
      )}
      {adminStock !== undefined && row.kind === "filed" && (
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

// Each column's width in rem, wrapping inside it, a two-figure cell's
// figures one over the other, so the row fits the tab beside the Shell's
// sidebar on a 1366 px screen: 62.75rem without Purpose's growth.
const CELL = "whitespace-pre-line [&:is(td)]:py-2 [&:is(td)]:align-top"

// The row as KDataTable's columns. A cell reads only its row, `tip` and
// `adminStock`, which make a new array when they change.
const columnsOf = (tip: Tip, adminStock: StockCode | undefined) =>
  Effect.succeed<ReadonlyArray<KColumn<ListRow>>>([
    {
      key: "day",
      label: "Published or KSEI day\nTransactions",
      className: cn(CELL, "min-w-[7rem]"),
      cell: (row) => (
        <span className="flex flex-col">
          <span className="num">{Effect.runSync(day(row.day))}</span>
          <span className="num text-[12px] text-muted-foreground">
            <TransactionDays row={row} />
          </span>
        </span>
      ),
    },
    {
      key: "holder",
      label: "Holder",
      className: cn(CELL, "min-w-[11.5rem] @min-[100rem]:min-w-[20rem]"),
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <HolderName row={row} />
          <Tags row={row} tip={tip} />
        </span>
      ),
    },
    {
      key: "netChange",
      label: "Stake before → after\nNet change",
      align: "right",
      className: cn(CELL, "min-w-[9rem] @min-[100rem]:min-w-[13rem]"),
      cell: (row) => (
        <Holding
          row={row}
          tip={tip}
          end
          className="ml-auto flex flex-col items-end justify-start gap-0 text-right whitespace-pre-line"
        />
      ),
    },
    {
      key: "buys",
      label: "Buys · Sells · Other",
      align: "right",
      className: cn(CELL, "min-w-[8.75rem]"),
      cell: (row) => (
        <span className="flex items-start justify-end gap-1">
          <TransactionCounts row={row} />
          {row.kind === "filed" && (
            <span className="-my-[3px] flex">
              <TransactionsToggle row={row} />
            </span>
          )}
        </span>
      ),
    },
    {
      key: "averageBuyPrice",
      label: "Avg buy\nAvg sell",
      align: "right",
      className: cn(CELL, "min-w-[6rem]"),
      cell: (row) => (
        <span className="flex flex-col">
          <span>{Effect.runSync(price(row.averageBuyPrice))}</span>
          <span>{Effect.runSync(price(row.averageSellPrice))}</span>
        </span>
      ),
    },
    {
      key: "ksei",
      label: "Brokers",
      className: cn(CELL, "min-w-[6.5rem] @min-[100rem]:min-w-[12rem]"),
      cell: (row) => <Brokers row={row} tip={tip} />,
    },
    {
      key: "purposes",
      label: "Purpose",
      // The header's full width, and no width of the cell's own: the
      // purposes take what the other columns leave, cut to it.
      className: cn(CELL, "w-full min-w-[8rem] [&:is(td)]:max-w-0"),
      cell: (row) => <Purposes purposes={row.purposes ?? []} tip={tip} />,
    },
    {
      key: "sources",
      label: "Source",
      className: cn(CELL, "min-w-[6rem]"),
      cell: (row) => <Sources row={row} adminStock={adminStock} />,
    },
  ])

function InsiderTable({
  rows,
  tip,
  adminStock,
}: {
  rows: ReadonlyArray<ListRow>
  tip: Tip
  adminStock: StockCode | undefined
}) {
  const isOpened = useIsOpened()
  const columns = useMemo(
    () => Effect.runSync(columnsOf(tip, adminStock)),
    [tip, adminStock]
  )
  return (
    <KDataTable
      label={ROWS}
      columns={columns}
      rows={rows}
      getRowId={(row) => Effect.runSync(rowKey(row))}
      detail={(row) =>
        row.kind === "filed" && isOpened(row) ? (
          <Transactions row={row} tip={tip} />
        ) : undefined
      }
      className={cn("hidden", WIDE)}
    />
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
  row: ListRow
  tip: Tip
  adminStock: StockCode | undefined
}) {
  return (
    <li
      aria-label={`${row.holder}, ${Effect.runSync(day(row.day))}${row.kind === "ksei" ? ", KSEI move" : ""}`}
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-[13px]"
    >
      <div className="flex flex-col items-start gap-1">
        <HolderName row={row} />
        <Tags row={row} tip={tip} />
      </div>
      <Holding
        row={row}
        tip={tip}
        end={false}
        className="flex w-full items-start justify-between gap-3 text-left whitespace-normal"
      />
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2">
        <Field label={row.kind === "ksei" ? "KSEI day" : "Published"}>
          {Effect.runSync(day(row.day))}
        </Field>
        <Field label="Buys · Sells · Other">
          <TransactionCounts row={row} />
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
        <Field label="Brokers">
          <Brokers row={row} tip={tip} />
        </Field>
        <Field label="Source">
          <Sources row={row} adminStock={adminStock} />
        </Field>
        <div className="col-span-2 min-w-0">
          <Field label="Purpose">
            <Purposes purposes={row.purposes ?? []} tip={tip} />
          </Field>
        </div>
      </dl>
      {row.kind === "filed" && <CardTransactions row={row} tip={tip} />}
    </li>
  )
}

// Older and Newer, each a link to its page, the stock's other params kept.
function Paging({ page }: { page: InsiderTabPage }) {
  if (page.older === undefined && page.newer === undefined) return null
  return (
    <nav aria-label={`Pages of ${ROWS}`} className="flex justify-end gap-2">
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
