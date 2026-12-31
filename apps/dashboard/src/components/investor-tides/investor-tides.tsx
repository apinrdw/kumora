// The Investor Tides page (apinrdw/kumora#679, #680; spec apinrdw/kumora#673's
// prototype, redesigned from the throwaway prototypes on branches
// prototype/investor-tides-tide-map and prototype/investor-tides-fill):
// across the market, every above-5% holder that moved on one trading day
// (Daily), or ≥1% holder in one above-1% report month (Monthly). Under a tape
// of the last periods' tides it lists the stocks by stock code with their
// holders' moves, beside a rail of the shown stocks' tides ranked and the
// largest holder moves, brokers, stake changes and crossings. A stock opens
// its Daily holders at that day, or Major holders in that month, and its
// Investor Harbor.
import { Link } from "@tanstack/react-router"
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area"
import type { StockCode, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"

import {
  type HoveredStock,
  makeHoveredStock,
  useLit,
} from "@/components/investor-tides/hovered-stock"
import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSourceLine } from "@/components/k/source-line"
import { Delta } from "@/components/k/delta"
import { kCard, kFocus } from "@/components/k/styles"
import { KTooltip } from "@/components/k/tooltip"
import {
  LotsChange,
  MoveChip,
  OpenInvestorHarborLink,
  offListText,
  percentChangeSize,
  stakeChangeText,
  THRESHOLDS,
  ThroughChips,
  Trend,
} from "@/components/stocks/holder-cells"
import { useSearchDraft } from "@/components/use-search-draft"
import { monthOf, type MoveKind, TREND_PERIODS } from "@/domain/holdings"
import { CLOSES_NOT_READ, uncountedText } from "@/lib/close-texts"
import { changeText, compactIdr, count, rupiah } from "@/lib/format"
import {
  brokerTides,
  crossingLines,
  type Direction,
  type InvestorTides,
  largestMoves,
  type MoveCounts,
  type MoveFilter,
  type MoveLine,
  type NoTide,
  type StockTide,
  stakeChanges,
  stripScale,
  visibleStocks,
} from "@/lib/investor-tides"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"
import { type StockSearch, tabSearch } from "@/lib/stock-search"

export type InvestorTidesPageProps = {
  kind: MoveKind
  // Undefined when no period of `kind` is parsed.
  moves: InvestorTides | undefined
  direction: Direction
  filter: MoveFilter
  search: string
  // The stock picked on the rail or the list.
  stock: StockCode | undefined
  onDirection: (direction: Direction) => void
  onFilter: (filter: MoveFilter) => void
  onSearch: (search: string) => void
  onPeriod: (period: WibDate) => void
  onKind: (kind: MoveKind) => void
  onStock: (stock: StockCode | undefined) => void
}

const COLUMNS = [
  "Holder",
  "Move",
  "Through",
  "Value",
  "Lots",
  "Stake",
  "Trend",
] as const
type Column = (typeof COLUMNS)[number]

const RIGHT: ReadonlySet<Column> = new Set(["Value", "Lots", "Stake", "Trend"])

// Where a stock leads: its panel of the kind, at the period.
interface StockLink {
  readonly search: StockSearch
  readonly hash: string
}

// What differs between a trading day's above-5% moves and a month's ≥1%.
const KINDS: Record<
  MoveKind,
  {
    readonly label: string
    readonly period: (date: WibDate) => Effect.Effect<string>
    readonly unit: string
    readonly units: string
    // How the empty list puts the period: "on 20 Nov 2026", "in Oct 2026".
    readonly at: string
    readonly report: string
    // Whose close a value is at.
    readonly close: string
    readonly columns: ReadonlyArray<Column>
    // Whether it can have a Transfer: a month lists no accounts.
    readonly transfers: boolean
    readonly link: (period: WibDate) => Effect.Effect<StockLink>
    readonly notes: Readonly<Partial<Record<Column, string>>>
  }
> = {
  daily: {
    label: "Daily",
    period: dayDateLabel,
    unit: "day",
    units: "trading days",
    at: "on",
    report: "above-5% report",
    close: "the day's close",
    columns: COLUMNS,
    transfers: true,
    // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
    // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
    link: (holdersDay) =>
      Effect.map(tabSearch("holdings"), (tab) => ({
        search: { ...tab, holdersDay },
        hash: "daily-holders",
      })),
    notes: {
      Move: "Against the parsed day before, following shares. New and Off list cross the 5% line; the report lists nobody under it.",
      Through:
        "The broker codes of the accounts whose shares changed, largest change first; Custodian for an account at a bank or other custodian that is not an exchange member. A Transfer's total is unchanged but shares moved between brokers, shown from → to.",
      Value:
        "The change in shares at the stock's close that day. New and Off list count only their stake above 5%, at least what crossed. The values sum to the stock's tide.",
      Lots: "The change in shares: a New holder's whole holding in, an Off-list holder's last out, a Transfer's lots moved.",
      Stake:
        "Percent of listed shares as IDX publishes it each trading day, before → now, with its change.",
      Trend: `The change in lots on each of the last ${TREND_PERIODS} trading days up to the selected one: blue where the holder entered the list, grey where it left, a tick where it transferred.`,
    },
  },
  monthly: {
    label: "Monthly",
    period: monthLabel,
    unit: "month",
    units: "months",
    at: "in",
    report: "above-1% report",
    close: "the report-date close",
    // The above-1% report lists no accounts.
    columns: COLUMNS.filter((column) => column !== "Through"),
    transfers: false,
    // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
    // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
    link: Effect.fnUntraced(function* (period) {
      return {
        search: {
          ...(yield* tabSearch("holdings")),
          // Decision: the Holdings tab's monthly panels share one month and one origin
          // (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
          month: yield* monthOf(period),
        },
        hash: "major-holders",
      }
    }),
    notes: {
      Move: "Against the report month before, following the change in percent, as Major holders' do. New and Off list cross the 1% line.",
      Value:
        "The change in shares at the stock's close on the report date. New and Off list count only their stake above 1%, at least what crossed. The values sum to the stock's tide.",
      Lots: "The change in total holding, scrip included: a New holder's whole holding in, an Off-list holder's last out.",
      Stake:
        "Percent of listed shares as IDX publishes it each month, before → now, with its change.",
      Trend: `The change in lots in each of the last ${TREND_PERIODS} report months up to the selected one: blue where the holder entered the list, grey where it left.`,
    },
  },
}

const DIRECTION_OPTIONS = [
  { value: "all", label: "All" },
  { value: "in", label: "In" },
  { value: "out", label: "Out" },
] as const satisfies ReadonlyArray<{ value: Direction; label: string }>

const FILTERS: ReadonlyArray<{
  filter: MoveFilter
  label: string
  of: (counts: MoveCounts) => number
}> = [
  {
    filter: "all",
    label: "All",
    of: (counts) =>
      counts.new + counts.up + counts.down + counts.transfer + counts.offList,
  },
  { filter: "new", label: "New", of: (counts) => counts.new },
  { filter: "up", label: "Up", of: (counts) => counts.up },
  { filter: "down", label: "Down", of: (counts) => counts.down },
  { filter: "transfer", label: "Transfer", of: (counts) => counts.transfer },
  { filter: "off list", label: "Off list", of: (counts) => counts.offList },
]

const MOVE_LABEL: Record<MoveLine["move"], string> = {
  new: "New",
  up: "Up",
  down: "Down",
  transfer: "Transfer",
  "off list": "Off list",
}

const UNTIDED: Record<NoTide, string> = {
  "not read": "Closes not read",
  "no close": "No close",
  "split held": "Split held",
  "split ratio unknown": "Split ratio not known",
  "transfer only": "Transfer only",
}

// How many rows each panel beside the stocks lists.
const PANEL_ROWS = 40

// The four panels under Ranked tides, as the picker between them names them
// where only one shows.
const PANELS = [
  { value: "holders", label: "Largest moves" },
  { value: "brokers", label: "Brokers" },
  { value: "stakes", label: "Stakes" },
  { value: "crossings", label: "Crossings" },
] as const
type PanelKey = (typeof PANELS)[number]["value"]

// A tide or a holder's value as a screen reader names it, with its sign.
const idr = (value: number) => Effect.runSync(compactIdr(value))

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
/** −Rp1.2 B → `Rp1.2 B`: a tide's size, its direction left to its triangle. */
const rupiahSize = (value: number) => rupiah(Math.abs(value))

// A tide as text, `▲ Rp1.2 B`, where a label names it for a screen reader.
const tideText = (value: number) =>
  Effect.runSync(changeText(value, rupiahSize))

const tone = (value: number | undefined) =>
  value === undefined || value === 0
    ? "text-muted-foreground"
    : value > 0
      ? "text-up"
      : "text-down"

// The id of a stock's rows, which the rail scrolls to.
const rowsId = (code: StockCode) => `tide-${code}`

export function InvestorTidesPage(props: InvestorTidesPageProps) {
  const { kind, moves, onKind } = props
  // Kept here: Tides goes away for a kind with no parsed period, and would
  // take the text along.
  const [search, setSearch] = useSearchDraft(props.search, props.onSearch)
  return (
    <div className="flex flex-col gap-4">
      <Intro kind={kind} moves={moves} onKind={onKind} />
      {moves && (
        <Tides {...props} moves={moves} search={search} onSearch={setSearch} />
      )}
    </div>
  )
}

// The title, the kind's toggle, the headline and where its figures come
// from.
function Intro({
  kind,
  moves,
  onKind,
}: Pick<InvestorTidesPageProps, "kind" | "moves" | "onKind">) {
  const of = KINDS[kind]
  const lines =
    moves === undefined
      ? [
          `No ${of.unit} of IDX's above-${THRESHOLDS[kind]} report is parsed yet.`,
        ]
      : Effect.runSync(headline(moves))
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[24px] leading-8 font-bold tracking-tight">
          Investor Tides
        </h1>
        <div className="text-[12.5px]">
          <KSegmentedControl
            label="Kind"
            options={(Object.keys(KINDS) as ReadonlyArray<MoveKind>).map(
              (each) => ({ value: each, label: KINDS[each].label })
            )}
            value={kind}
            onPick={onKind}
          />
        </div>
      </div>
      <p className="text-[15px] leading-[22px]">
        {lines.map((line, index) => (
          <span key={index} className="block">
            {line}
          </span>
        ))}
      </p>
      {moves && (
        <KSourceLine
          source={`IDX ${of.report}`}
          extra={<span>Valued at {of.close}</span>}
        />
      )}
    </div>
  )
}

// Why none of `stocks` has a tide; undefined with no stock.
const noTideText = (stocks: ReadonlyArray<StockTide>) => {
  const reasons = new Set(stocks.map(({ untided }) => untided))
  if (reasons.size === 0) return undefined
  if (reasons.has("not read")) return CLOSES_NOT_READ
  return reasons.size === 1 && reasons.has("no close")
    ? "No stock has a close for it, so no tide."
    : "No stock has a tide."
}

// The headline's lines: how many moved against which period, then the
// stocks the tide ran furthest in and out.
const headline = Effect.fnUntraced(function* (moves: InvestorTides) {
  const of = KINDS[moves.kind]
  const period = yield* of.period(moves.period)
  if (moves.against === undefined)
    return [
      `${period} is the first ${of.unit} parsed, so nothing to compare it with.`,
    ]
  const against = yield* of.period(moves.against)
  // The period before without its year when it shares the period's.
  const year = period.slice(-4)
  const before = against.endsWith(year) ? against.slice(0, -5) : against
  const first = `${yield* count(moves.lines.length, "holder move", "holder moves")} in ${yield* count(moves.stockCount, "stock", "stocks")}, ${period} vs ${before}`
  if (moves.tide === undefined) {
    const none = noTideText(moves.stocks)
    return none === undefined ? [first] : [first, none]
  }
  const tided = moves.stocks
    .filter((stock) => stock.tide !== undefined)
    .sort((a, b) => (b.tide ?? 0) - (a.tide ?? 0))
  const most = tided[0]
  const least = tided.at(-1)
  const led = [
    most?.tide !== undefined && most.tide > 0
      ? `Biggest in ${most.code} ${yield* changeText(most.tide, rupiahSize)}`
      : undefined,
    least?.tide !== undefined && least.tide < 0
      ? `Biggest out ${least.code} ${yield* changeText(least.tide, rupiahSize)}`
      : undefined,
  ].filter((part) => part !== undefined)
  return led.length > 0 ? [first, led.join(" · ")] : [first]
})

// The period's tape, filters, stocks and the rail beside them.
function Tides({
  moves,
  direction,
  filter,
  search,
  stock,
  onDirection,
  onFilter,
  onSearch,
  onPeriod,
  onStock,
}: InvestorTidesPageProps & { moves: InvestorTides }) {
  const [hovered] = useState(() => Effect.runSync(makeHoveredStock))
  const of = KINDS[moves.kind]
  const shown = Effect.runSync(
    visibleStocks(moves.stocks, direction, filter, search)
  )
  const pick = (code: StockCode) => {
    onStock(code === stock ? undefined : code)
    document
      .getElementById(rowsId(code))
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }
  return (
    <>
      <Tape moves={moves} onPeriod={onPeriod} />
      <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
        <KSegmentedControl
          label="Direction"
          options={DIRECTION_OPTIONS}
          value={direction}
          onPick={onDirection}
        />
        <KSegmentedControl
          label="Move"
          options={FILTERS.filter(
            (each) => each.filter !== "transfer" || of.transfers
          ).map((each) => ({
            value: each.filter,
            label: `${each.label} ${each.of(moves.counts)}`,
          }))}
          value={filter}
          onPick={onFilter}
        />
        <input
          type="search"
          aria-label="Search stock, holder or broker"
          placeholder="Stock, holder, broker"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className={cn(
            "bg-canvas w-full max-w-70 rounded-md border border-border px-2.5 py-1.5 text-[13px]",
            kFocus
          )}
        />
      </div>
      <div className="grid items-start gap-4 min-[100rem]:grid-cols-[minmax(0,1fr)_30rem] min-[160rem]:grid-cols-[minmax(0,94rem)_minmax(0,1fr)]">
        <section
          aria-labelledby="tide-stocks"
          className={cn(kCard, "flex min-w-0 flex-col gap-2")}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="tide-stocks" className="text-[15px] font-semibold">
              Stocks
            </h2>
            <span className="text-[12px] text-muted-foreground">
              {shown.length} of {moves.stockCount} stocks · by stock code
            </span>
          </div>
          <StockList
            moves={moves}
            stocks={shown}
            hovered={hovered}
            picked={stock}
            onPick={(code) => onStock(code === stock ? undefined : code)}
          />
        </section>
        <Rail
          moves={moves}
          stocks={shown}
          picked={stock}
          onPick={pick}
          onHover={hovered.set}
        />
      </div>
    </>
  )
}

// The last periods' tides, newest right, one cell each: its net tide, what
// flowed in and out, and how many holders moved. Picking one reads it.
function Tape({
  moves,
  onPeriod,
}: {
  moves: InvestorTides
  onPeriod: (period: WibDate) => void
}) {
  const of = KINDS[moves.kind]
  const { strip } = moves
  const view = useRef<HTMLDivElement>(null)
  const full = Effect.runSync(
    stripScale(strip.flatMap(({ tide }) => (tide ? [tide.in, tide.out] : [])))
  )
  const { period: selected } = moves
  // Bring the selected period into view, the newest at the right end.
  useEffect(() => {
    const viewport = view.current
    const cell = viewport?.querySelector(`[data-period="${selected}"]`)
    if (!viewport || !cell) return
    const shown = viewport.getBoundingClientRect()
    const at = cell.getBoundingClientRect()
    if (at.right > shown.right) viewport.scrollLeft += at.right - shown.right
    else if (at.left < shown.left) viewport.scrollLeft -= shown.left - at.left
  }, [selected])
  const bar = (value: number) =>
    `${Math.max(2, Math.min(1, value / full) * 100)}%`
  return (
    <section
      aria-labelledby="tide-tape"
      className={cn(kCard, "flex min-w-0 flex-col gap-2")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="tide-tape" className="text-[15px] font-semibold">
          Tide by period
        </h2>
        <span className="text-[12px] text-muted-foreground">
          Last {strip.length} {of.units}, newest right. Pick one to read it.
        </span>
      </div>
      <ScrollArea type="auto" className="rounded-none border-0">
        <ScrollAreaViewport ref={view} className="pb-3">
          <ScrollAreaContent className="grid auto-cols-[minmax(7rem,1fr)] grid-flow-col gap-0.5 p-0">
            {strip.map(({ period, counts, tide }) => {
              const label = Effect.runSync(of.period(period))
              const [big, small] =
                moves.kind === "daily"
                  ? label.split(" ")
                  : [label.slice(0, 3), label.slice(-4)]
              return (
                <button
                  key={period}
                  type="button"
                  data-period={period}
                  aria-pressed={period === selected}
                  aria-label={`${label}: ${
                    tide
                      ? `in ${idr(tide.in)}, out ${idr(tide.out)}`
                      : "no tide"
                  }, ${counts.new + counts.up + counts.down + counts.transfer + counts.offList} holder moves`}
                  onClick={() => onPeriod(period)}
                  className={cn(
                    "bg-canvas aria-pressed:border-border-strong aria-pressed:bg-selected flex min-w-0 flex-col gap-1 rounded-md border border-transparent px-2 pt-2 pb-1.5 text-left text-[11.5px] hover:border-border",
                    kFocus
                  )}
                >
                  <span className="text-[12px] font-bold">
                    {big}
                    <span className="ml-1 font-medium text-muted-foreground">
                      {small}
                    </span>
                  </span>
                  <span className="num text-[12.5px] font-bold whitespace-nowrap">
                    {tide ? (
                      <Delta value={tide.in + tide.out} size={rupiahSize} />
                    ) : (
                      <span className="font-normal text-muted-foreground">
                        No tide
                      </span>
                    )}
                  </span>
                  {tide && (
                    <>
                      <span className="my-0.5 flex flex-col gap-0.5">
                        <i
                          className="bg-up block h-1.5 rounded-xs"
                          style={{ width: bar(tide.in) }}
                        />
                        <i
                          className="bg-down block h-1.5 rounded-xs"
                          style={{ width: bar(-tide.out) }}
                        />
                      </span>
                      <span className="num whitespace-nowrap text-muted-foreground">
                        {Effect.runSync(rupiahSize(tide.in))} in
                        <br />
                        {Effect.runSync(rupiahSize(tide.out))} out
                      </span>
                    </>
                  )}
                  <span className="text-muted-foreground">
                    {Effect.runSync(
                      count(
                        counts.new +
                          counts.up +
                          counts.down +
                          counts.transfer +
                          counts.offList,
                        "move",
                        "moves"
                      )
                    )}
                  </span>
                </button>
              )
            })}
          </ScrollAreaContent>
        </ScrollAreaViewport>
        <ScrollAreaScrollbar orientation="horizontal">
          <ScrollAreaThumb />
        </ScrollAreaScrollbar>
      </ScrollArea>
    </section>
  )
}

interface Picking {
  picked: StockCode | undefined
  onPick: (code: StockCode) => void
  onHover: (code: StockCode | undefined) => void
}

// Beside the stocks: their tides ranked, then the four panels drawn from the
// same stocks. A wide screen keeps it in view as the list scrolls, each panel
// scrolling on its own: a column at 100rem, three columns at 160rem, five in
// a row at 240rem. Narrower, it follows the list. In the one column the four
// can't share its height, so a picker shows one of them at a time.
function Rail({
  moves,
  stocks,
  picked,
  onPick,
  onHover,
}: Picking & { moves: InvestorTides; stocks: ReadonlyArray<StockTide> }) {
  const { kind } = moves
  const [panel, setPanel] = useState<PanelKey>("holders")
  const holders = Effect.runSync(largestMoves(stocks, PANEL_ROWS))
  const stakes = Effect.runSync(stakeChanges(stocks, PANEL_ROWS))
  const crossings = Effect.runSync(crossingLines(stocks, PANEL_ROWS))
  const lineRow = (sub: (line: MoveLine) => string) => (line: MoveLine) => ({
    key: `${line.code} ${line.holder}`,
    code: line.code,
    who: line.name,
    sub: `${line.code} · ${sub(line)}`,
    value: line.value,
    least: line.move === "new" || line.move === "off list",
  })
  return (
    <div
      onPointerLeave={() => onHover(undefined)}
      className="flex min-w-0 flex-col gap-4 min-[100rem]:sticky min-[100rem]:top-18 min-[100rem]:h-[calc(100dvh-5.5rem)] min-[160rem]:grid min-[160rem]:grid-cols-3 min-[160rem]:grid-rows-2 min-[240rem]:grid-cols-5 min-[240rem]:grid-rows-1"
    >
      <Panel
        title="Ranked tides"
        note="Every stock shown, in to out"
        className="min-[100rem]:flex-[1.4_1_0] min-[160rem]:row-span-2 min-[240rem]:row-span-1"
        viewport="max-h-96"
        footer={
          <UntidedSummary stocks={stocks} onPick={onPick} onHover={onHover} />
        }
      >
        <RankedBars
          stocks={stocks}
          picked={picked}
          onPick={onPick}
          onHover={onHover}
        />
      </Panel>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4 min-[100rem]:flex min-[100rem]:min-h-0 min-[100rem]:flex-[3_1_0] min-[100rem]:flex-col min-[160rem]:contents">
        <div className="hidden text-[12.5px] min-[100rem]:max-[160rem]:block [&_[role=radio]]:flex-1">
          <KSegmentedControl
            label="Panel"
            options={PANELS}
            value={panel}
            onPick={setPanel}
          />
        </div>
        <Panel
          title="Largest holder moves"
          note="By value, either way"
          off={panel !== "holders"}
        >
          <Board
            rows={holders.map(lineRow((line) => MOVE_LABEL[line.move]))}
            onPick={onPick}
            onHover={onHover}
          />
        </Panel>
        <Panel
          title="Brokers"
          off={panel !== "brokers"}
          note={
            kind === "daily"
              ? "Net value through each move's largest broker"
              : undefined
          }
        >
          {kind === "daily" ? (
            <Board
              rows={Effect.runSync(brokerTides(stocks, PANEL_ROWS)).map(
                ({ broker, value, moves: each }) => ({
                  key: broker,
                  code: undefined,
                  who: broker === "custodian" ? "Custodian" : broker,
                  sub: Effect.runSync(count(each, "move", "moves")),
                  value,
                  least: false,
                })
              )}
              onPick={onPick}
              onHover={onHover}
            />
          ) : (
            <p className="text-[12.5px] text-muted-foreground">
              The above-1% report lists no accounts, so a month has no brokers.
            </p>
          )}
        </Panel>
        <Panel
          title="Biggest stake changes"
          note="By change in percent"
          off={panel !== "stakes"}
        >
          <Board
            rows={stakes.map((line) => ({
              ...lineRow((each) =>
                Effect.runSync(stakeChangeText(each.stake, kind))
              )(line),
              value: line.percentageChange,
              least: false,
            }))}
            size={percentChangeSize}
            onPick={onPick}
            onHover={onHover}
          />
        </Panel>
        <Panel
          title="Crossings"
          note={`Holders that crossed the ${THRESHOLDS[kind]} line`}
          off={panel !== "crossings"}
        >
          <Board
            rows={crossings.map(lineRow((line) => MOVE_LABEL[line.move]))}
            onPick={onPick}
            onHover={onHover}
          />
        </Panel>
      </div>
    </div>
  )
}

// A card of the rail: its title and note, its rows scrolling on their own
// under them, and what stays below.
function Panel({
  title,
  note,
  className,
  viewport = "max-h-80",
  off = false,
  footer,
  children,
}: {
  title: string
  note?: string | undefined
  className?: string
  // The rows' height where the rail follows the list.
  viewport?: string
  // Whether the picker shows another panel, where it shows one at a time.
  off?: boolean
  footer?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      data-off={off || undefined}
      className={cn(
        kCard,
        "flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden min-[100rem]:flex-1 min-[100rem]:max-[160rem]:data-off:hidden",
        className
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h2 id={id} className="text-[15px] font-semibold">
          {title}
        </h2>
        {note && (
          <span className="text-[12px] text-muted-foreground">{note}</span>
        )}
      </div>
      <ScrollArea
        type="auto"
        // The scrollbar in the card's right padding, beside the rows.
        className="-mr-3 min-h-0 flex-1 rounded-none border-0"
      >
        <ScrollAreaViewport
          role="region"
          // Not the card's name: the card is a region of its own.
          aria-label={`${title} list`}
          tabIndex={0}
          className={cn(
            "overscroll-contain min-[100rem]:max-h-none",
            viewport,
            kFocus
          )}
        >
          <ScrollAreaContent className="p-0 pr-3">{children}</ScrollAreaContent>
        </ScrollAreaViewport>
        <ScrollAreaScrollbar orientation="vertical">
          <ScrollAreaThumb />
        </ScrollAreaScrollbar>
      </ScrollArea>
      {footer}
    </section>
  )
}

interface BoardRow {
  readonly key: string
  // The stock it picks; none for a broker.
  readonly code: StockCode | undefined
  readonly who: string
  readonly sub: string
  readonly value: number | undefined
  // Whether the value is at least what it shows: a crossing's.
  readonly least: boolean
}

// A panel's rows: who, what and where, its value, and a bar of its size
// against the largest.
function Board({
  rows,
  size = rupiahSize,
  onPick,
  onHover,
}: Omit<Picking, "picked"> & {
  rows: ReadonlyArray<BoardRow>
  size?: (value: number) => Effect.Effect<string>
}) {
  if (rows.length === 0)
    return <p className="text-[12.5px] text-muted-foreground">None shown.</p>
  const largest = Math.max(1, ...rows.map(({ value }) => Math.abs(value ?? 0)))
  return (
    <ul className="flex flex-col text-[12.5px]">
      {rows.map(({ key, code, who, sub, value, least }) => {
        const body = (
          <>
            <span className="min-w-0 truncate">
              {who}
              <span className="ml-1.5 text-[11.5px] text-muted-foreground">
                {sub}
              </span>
            </span>
            <span className="num text-right whitespace-nowrap">
              {least && value !== undefined && (
                <span className="mr-1 text-[11.5px] text-muted-foreground">
                  at least
                </span>
              )}
              <Delta value={value} size={size} />
            </span>
            <span className="col-span-2 block h-[3px] overflow-hidden rounded-xs bg-border">
              <i
                className={cn(
                  "block h-full",
                  (value ?? 0) >= 0 ? "bg-up" : "bg-down"
                )}
                style={{
                  width: `${(Math.abs(value ?? 0) / largest) * 100}%`,
                }}
              />
            </span>
          </>
        )
        const row =
          "grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 px-0.5 py-1.5 text-left"
        return (
          <li key={key} className="border-b border-border last:border-b-0">
            {code === undefined ? (
              <div className={row}>{body}</div>
            ) : (
              <button
                type="button"
                onClick={() => onPick(code)}
                onPointerEnter={() => onHover(code)}
                className={cn(row, "hover:bg-elevated rounded-xs", kFocus)}
              >
                {body}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// A row per tided stock, ranked by tide, in to the right.
function RankedBars({
  stocks,
  picked,
  onPick,
  onHover,
}: Picking & { stocks: ReadonlyArray<StockTide> }) {
  const tided = stocks
    .filter((stock) => stock.tide !== undefined)
    .sort((a, b) => (b.tide ?? 0) - (a.tide ?? 0))
  if (tided.length === 0)
    return (
      <p className="text-[12.5px] text-muted-foreground">
        No stock shown has a tide.
      </p>
    )
  const largest = Math.max(1, ...tided.map(({ tide }) => Math.abs(tide ?? 0)))
  return (
    <div className="flex flex-col">
      {tided.map(({ code, tide = 0 }) => {
        const width = `${(Math.abs(tide) / largest) * 100}%`
        return (
          <button
            key={code}
            type="button"
            aria-label={`${code} tide ${idr(tide)}`}
            aria-pressed={code === picked}
            onClick={() => onPick(code)}
            onPointerEnter={() => onHover(code)}
            className={cn(
              "hover:bg-elevated aria-pressed:bg-selected grid h-6.5 w-full grid-cols-[5ch_minmax(0,1fr)_minmax(0,1fr)_15ch] items-center gap-x-2 rounded-xs px-1.5 text-left",
              kFocus
            )}
          >
            <span className="text-[13px] font-semibold">{code}</span>
            <span className="border-border-strong flex h-full items-center justify-end border-r">
              {tide < 0 && (
                <i className="bg-down h-3 rounded-l-xs" style={{ width }} />
              )}
            </span>
            <span className="flex h-full items-center">
              {tide > 0 && (
                <i className="bg-up h-3 rounded-r-xs" style={{ width }} />
              )}
            </span>
            <span
              className={cn(
                "num text-right text-[12.5px] whitespace-nowrap",
                tone(tide)
              )}
            >
              {tideText(tide)}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// The stocks shown with no tide, as a count by reason that opens to them.
function UntidedSummary({
  stocks,
  onPick,
  onHover,
}: Omit<Picking, "picked"> & { stocks: ReadonlyArray<StockTide> }) {
  const untided = stocks.filter((stock) => stock.untided !== undefined)
  if (untided.length === 0) return null
  const reasons = (Object.keys(UNTIDED) as ReadonlyArray<NoTide>)
    .map((reason) => ({
      reason,
      count: untided.filter((stock) => stock.untided === reason).length,
    }))
    .filter(({ count: each }) => each > 0)
  return (
    <details className="max-h-40 shrink-0 overflow-y-auto text-[12px] text-muted-foreground">
      <summary
        className={cn(
          "hover:text-secondary-text w-max max-w-full cursor-pointer rounded-xs",
          kFocus
        )}
      >
        No tide: {Effect.runSync(count(untided.length, "stock", "stocks"))} (
        {reasons
          .map(
            ({ reason, count: each }) =>
              `${UNTIDED[reason].toLowerCase()} ${each}`
          )
          .join(", ")}
        )
      </summary>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {untided.map(({ code, untided: reason }) => (
          <button
            key={code}
            type="button"
            title={reason && UNTIDED[reason]}
            onClick={() => onPick(code)}
            onPointerEnter={() => onHover(code)}
            className={cn(
              "border-border-strong bg-surface text-secondary-text hover:bg-elevated rounded-xs border px-1.5 text-[12px]",
              kFocus
            )}
          >
            {code}
          </button>
        ))}
      </div>
    </details>
  )
}

// How many of each stock's lines the server renders: ROWS_SHOWN in all, the
// first stocks' first, so a stock of many lines can't take the bound alone.
const linesBound = (stocks: ReadonlyArray<StockTide>) => {
  let left = ROWS_SHOWN
  return stocks.map(({ lines }) => {
    const bound = Math.max(0, Math.min(left, lines.length))
    left -= bound
    return bound
  })
}

function StockList({
  moves,
  stocks,
  hovered,
  picked,
  onPick,
}: Omit<Picking, "onHover"> & {
  moves: InvestorTides
  stocks: ReadonlyArray<StockTide>
  hovered: HoveredStock
}) {
  const of = KINDS[moves.kind]
  const { columns } = of
  const bounds = linesBound(stocks)
  const empty =
    moves.against === undefined
      ? `Nothing to compare on the first ${of.unit} parsed.`
      : moves.lines.length === 0
        ? `No holder above ${THRESHOLDS[moves.kind]} moved ${of.at} ${Effect.runSync(of.period(moves.period))}.`
        : "No holder matches. Clear the search or pick All."
  return (
    <div
      className="-mx-2 overflow-x-auto"
      onPointerLeave={() => hovered.set(undefined)}
    >
      <table
        aria-label="Investor Tides by stock"
        // A phone stacks each move as a card: holder and move, then its
        // figures labelled; no Trend.
        className="w-full min-w-215 text-[13px] max-sm:min-w-0 [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-top max-sm:[&_tr[data-move]>*]:p-0"
      >
        <thead className="border-b border-border max-sm:hidden [&_th]:font-[450] [&_th]:whitespace-nowrap [&_th]:text-muted-foreground">
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className={cn(
                  "text-[12px]",
                  RIGHT.has(column) ? "text-right" : "text-left"
                )}
              >
                {of.notes[column] === undefined ? (
                  column
                ) : (
                  <KTooltip explain content={of.notes[column]}>
                    <button
                      type="button"
                      className={cn(
                        // Plain text with a dotted underline, as the data
                        // table's explained headers are.
                        "decoration-border-strong rounded-xs border-0! bg-transparent! p-0! font-[inherit]! text-inherit! underline decoration-dotted underline-offset-3 shadow-none!",
                        kFocus
                      )}
                    >
                      {column}
                    </button>
                  </KTooltip>
                )}
              </th>
            ))}
          </tr>
        </thead>
        {stocks.length === 0 ? (
          <tbody>
            <tr>
              <td colSpan={columns.length} className="text-muted-foreground">
                {empty}
              </td>
            </tr>
          </tbody>
        ) : (
          // Decision: a page renders a list of stored rows through BoundedRows
          // (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
          <BoundedRows
            rows={stocks}
            bound={bounds.filter((bound) => bound > 0).length}
          >
            {(stock, index) => (
              <StockRows
                key={stock.code}
                stock={stock}
                bound={bounds[index] ?? 0}
                moves={moves}
                hovered={hovered}
                picked={picked === stock.code}
                onPick={onPick}
              />
            )}
          </BoundedRows>
        )}
      </table>
    </div>
  )
}

function StockRows({
  stock,
  moves,
  bound,
  hovered,
  picked,
  onPick,
}: Pick<Picking, "onPick"> & {
  stock: StockTide
  moves: InvestorTides
  // The lines the server renders.
  bound: number
  hovered: HoveredStock
  picked: boolean
}) {
  const lit = useLit(hovered, stock.code, picked)
  const of = KINDS[moves.kind]
  const { search, hash } = Effect.runSync(of.link(moves.period))
  const { crossings } = stock
  return (
    <tbody
      id={rowsId(stock.code)}
      data-stock={stock.code}
      data-lit={lit || undefined}
      data-picked={picked || undefined}
      onPointerEnter={() => hovered.set(stock.code)}
      className="group/stock scroll-mt-20 border-b border-border last:border-b-0"
    >
      <tr>
        <th
          colSpan={of.columns.length}
          scope="rowgroup"
          className="group-data-lit/stock:bg-elevated group-data-picked/stock:bg-selected pt-2.5 text-left font-normal group-data-picked/stock:shadow-[inset_2px_0_0_var(--color-primary)]"
        >
          <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
            <Link
              to="/stocks/$code"
              params={{ code: stock.code }}
              search={search}
              hash={hash}
              aria-label={`${stock.code} ${stock.issuerName}`}
              className={cn("rounded-xs", kFocus)}
            >
              <span className="num text-[14px] font-semibold">
                {stock.code}
              </span>
              <span className="text-secondary-text ml-2 text-[12px]">
                {stock.issuerName}
              </span>
            </Link>
            {(crossings.in > 0 || crossings.out > 0) && (
              <span className="num text-[12px] text-muted-foreground">
                Crossings {crossings.in} in · {crossings.out} out
              </span>
            )}
            <OpenInvestorHarborLink search={{ stock: stock.code }} />
            <button
              type="button"
              aria-pressed={picked}
              onClick={() => onPick(stock.code)}
              className={cn(
                "ml-auto rounded-xs text-[14px] font-semibold",
                kFocus,
                stock.tide === undefined &&
                  "text-[12px] font-normal text-muted-foreground"
              )}
            >
              {stock.tide === undefined ? (
                `No tide · ${stock.untided ? UNTIDED[stock.untided] : ""}`
              ) : (
                <Delta value={stock.tide} size={rupiahSize} />
              )}
            </button>
          </div>
          {stock.uncounted !== undefined && (
            <p className="mt-1 text-[12px] text-muted-foreground">
              {Effect.runSync(uncountedText(stock.uncounted))}
            </p>
          )}
        </th>
      </tr>
      <BoundedRows rows={stock.lines} bound={bound}>
        {(line) => <MoveRow key={line.holder} line={line} kind={moves.kind} />}
      </BoundedRows>
    </tbody>
  )
}

function MoveRow({ line, kind }: { line: MoveLine; kind: MoveKind }) {
  return (
    <tr
      data-move
      className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-2 max-sm:py-2"
    >
      {KINDS[kind].columns.map((column) => (
        <MoveCell key={column} column={column} line={line} kind={kind} />
      ))}
    </tr>
  )
}

function MoveCell({
  column,
  line,
  kind,
}: {
  column: Column
  line: MoveLine
  kind: MoveKind
}) {
  switch (column) {
    case "Holder":
      return (
        <th scope="row" className="min-w-56 text-left font-normal">
          <div className="font-medium">{line.name}</div>
          {line.renamedFrom && (
            <div className="text-[12px] text-muted-foreground">
              Renamed from {line.renamedFrom}
            </div>
          )}
          {line.aliases.length > 0 && (
            <div className="text-[12px] text-muted-foreground">
              Also listed as {line.aliases.join("; ")}
            </div>
          )}
        </th>
      )
    case "Move":
      return (
        <td>
          <MoveChip
            move={line.move}
            since={undefined}
            offListTip={Effect.runSync(offListText(kind))}
          />
        </td>
      )
    case "Through":
      return (
        <td data-through className="max-sm:col-span-2">
          <ThroughChips through={line.through} transfer={line.transfer} />
        </td>
      )
    case "Value":
      return (
        <td
          data-label="Value"
          className={cn(
            "num text-right whitespace-nowrap max-sm:text-left max-sm:before:mr-1.5 max-sm:before:text-[11.5px] max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]"
          )}
        >
          {line.value === undefined ? (
            "—"
          ) : (
            <>
              {(line.move === "new" || line.move === "off list") && (
                <span className="mr-1 text-[11.5px] text-muted-foreground">
                  at least
                </span>
              )}
              <Delta value={line.value} size={rupiahSize} />
            </>
          )}
        </td>
      )
    case "Lots":
      return (
        <td
          data-label="Lots"
          className="num text-right whitespace-nowrap max-sm:text-left max-sm:before:mr-1.5 max-sm:before:text-[11.5px] max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]"
        >
          <LotsChange shareChange={line.shareChange} transfer={line.transfer} />
        </td>
      )
    case "Stake":
      return (
        <td
          data-label="Stake"
          className="num text-right whitespace-nowrap max-sm:text-left max-sm:before:mr-1.5 max-sm:before:text-[11.5px] max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]"
        >
          {Effect.runSync(stakeChangeText(line.stake, kind))}
          <StakeChange change={line.percentageChange} />
        </td>
      )
    case "Trend":
      return (
        <td className="text-right max-sm:hidden">
          <Trend
            cells={line.trend}
            name={line.name}
            periods={KINDS[kind].units}
          />
        </td>
      )
  }
}

// A stake's change in %; none where a side isn't listed.
function StakeChange({ change }: { change: number | undefined }) {
  if (change === undefined) return null
  return (
    <div className="text-[11.5px]">
      <Delta value={change} size={percentChangeSize} />
    </div>
  )
}
