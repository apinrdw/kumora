// The Investor Tides page (apinrdw/kumora#679, #680; spec apinrdw/kumora#673's
// prototype, redesigned from the throwaway prototype on branch
// prototype/investor-tides-tide-map): across the market, every above-5%
// holder that moved on one trading day (Daily), or ≥1% holder in one above-1%
// report month (Monthly). It leads with each stock's tide, the rupiah its
// holders moved in or out, as a tide map under a strip of the last periods'
// tides; then lists the stocks by stock code with their holders' moves. A
// stock opens its Daily holders at that day, or Major holders in that month,
// and its Investor Harbor.
import { Link } from "@tanstack/react-router"
import type { StockCode, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useRef, useState } from "react"

import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSourceLine } from "@/components/k/source-line"
import { Delta } from "@/components/k/delta"
import { kCard, kFocus } from "@/components/k/styles"
import { KTooltip } from "@/components/k/tooltip"
import { useSize } from "@/components/use-size"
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
import { monthOf, type MoveKind, TREND_PERIODS } from "@/domain/holdings"
import { changeText, compactIdr, count, rupiah } from "@/lib/format"
import { investorHarborMoveSearch } from "@/lib/investor-harbor-search"
import {
  type Direction,
  type InvestorTides,
  type MoveCounts,
  type MoveFilter,
  type MoveLine,
  type StockTide,
  type Untided,
  visibleStocks,
} from "@/lib/investor-tides"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"
import { type StockSearch, tabSearch } from "@/lib/stock-search"
import { stripScale, tideMap } from "@/lib/tide-map"

export type InvestorTidesPageProps = {
  kind: MoveKind
  // Undefined when no period of `kind` is parsed.
  moves: InvestorTides | undefined
  direction: Direction
  filter: MoveFilter
  search: string
  // The stock picked on the map or the list.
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
    // The strip's tick under a period's bars.
    readonly tick: (date: WibDate) => Effect.Effect<string>
    readonly unit: string
    readonly units: string
    // How the headline puts the period: "on 20 Nov 2026", "in Oct 2026".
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
    tick: (date) => Effect.succeed(String(Number(date.slice(8, 10)))),
    unit: "day",
    units: "trading days",
    at: "on",
    report: "above-5% report",
    close: "each stock's close that day",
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
    tick: (date) => Effect.map(monthLabel(date), (label) => label.slice(0, 3)),
    unit: "month",
    units: "months",
    at: "in",
    report: "above-1% report",
    close: "each stock's close on the report date",
    // The above-1% report lists no accounts.
    columns: COLUMNS.filter((column) => column !== "Through"),
    transfers: false,
    // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
    // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
    link: Effect.fnUntraced(function* (period) {
      return {
        search: {
          ...(yield* tabSearch("holdings")),
          holdersMonth: yield* monthOf(period),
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

const UNTIDED: Record<Untided, string> = {
  "no close": "No close",
  "transfer only": "Transfer only",
}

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

// The id of a stock's rows, which the map scrolls to.
const rowsId = (code: StockCode) => `tide-${code}`

export function InvestorTidesPage(props: InvestorTidesPageProps) {
  const { kind, moves, onKind } = props
  return (
    <div className="flex flex-col gap-4">
      <Intro kind={kind} moves={moves} onKind={onKind} />
      {moves && <Tides {...props} moves={moves} />}
    </div>
  )
}

// The title, the kind's toggle, the headline, where its figures come from,
// and the period's figures.
function Intro({
  kind,
  moves,
  onKind,
}: Pick<InvestorTidesPageProps, "kind" | "moves" | "onKind">) {
  const of = KINDS[kind]
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div className="flex max-w-[72ch] min-w-0 flex-col gap-1.5">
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
          {moves === undefined
            ? `No ${of.unit} of IDX's above-${THRESHOLDS[kind]} report is parsed yet.`
            : Effect.runSync(headline(moves))}
        </p>
        {moves && (
          <KSourceLine
            source={`IDX ${of.report} · ${Effect.runSync(of.period(moves.period))}${moves.against ? ` against ${Effect.runSync(of.period(moves.against))}` : ""}`}
            extra={<span>Values at {of.close}</span>}
          />
        )}
      </div>
      {moves && <Figures moves={moves} />}
    </div>
  )
}

// The period's strip, filters, tide map and stocks.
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
  // The stock under the pointer, on the map or the list.
  const [hovered, setHovered] = useState<StockCode>()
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
  const lit = hovered ?? stock
  return (
    <>
      <Strip moves={moves} onPeriod={onPeriod} />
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
      <div className="grid items-start gap-4 min-[160rem]:grid-cols-[minmax(0,1fr)_minmax(0,94rem)]">
        <section
          aria-labelledby="tide-map"
          className={cn(
            kCard,
            "flex min-w-0 flex-col gap-3 min-[160rem]:sticky min-[160rem]:top-18"
          )}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="tide-map" className="text-[15px] font-semibold">
              Tide map
            </h2>
            <span className="text-[12px] text-muted-foreground max-sm:hidden">
              Area is the size of a stock's tide; one far larger is capped.
            </span>
          </div>
          <TideMap
            stocks={shown}
            lit={lit}
            picked={stock}
            onPick={pick}
            onHover={setHovered}
          />
          <RankedBars
            stocks={shown}
            picked={stock}
            onPick={pick}
            onHover={setHovered}
          />
          <UntidedSummary stocks={shown} onPick={pick} onHover={setHovered} />
        </section>
        <section
          aria-labelledby="tide-stocks"
          className={cn(kCard, "flex min-w-0 flex-col gap-2 p-2")}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-2 pt-2">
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
            lit={lit}
            picked={stock}
            onPick={(code) => onStock(code === stock ? undefined : code)}
            onHover={setHovered}
          />
        </section>
      </div>
    </>
  )
}

const headline = Effect.fnUntraced(function* (moves: InvestorTides) {
  const of = KINDS[moves.kind]
  const period = yield* of.period(moves.period)
  if (moves.against === undefined)
    return `${period} is the first ${of.unit} parsed, so nothing to compare it with.`
  const threshold = THRESHOLDS[moves.kind]
  const moved = yield* count(
    moves.lines.length,
    `holder above ${threshold} moved`,
    `holders above ${threshold} moved`
  )
  const stocks = yield* count(moves.stockCount, "stock", "stocks")
  const sentence = `${moved} across ${stocks} ${of.at} ${period}, against ${yield* of.period(moves.against)}.`
  if (moves.tide === undefined)
    return moves.lines.length === 0
      ? sentence
      : `${sentence} No stock has a close for it, so no tide.`
  const tided = moves.stocks
    .filter((stock) => stock.tide !== undefined)
    .sort((a, b) => (b.tide ?? 0) - (a.tide ?? 0))
  const first = tided[0]
  const last = tided.at(-1)
  const led = [
    first?.tide !== undefined && first.tide > 0
      ? `led in by ${first.code} (${yield* changeText(first.tide, rupiahSize)})`
      : undefined,
    last?.tide !== undefined && last.tide < 0
      ? `out by ${last.code} (${yield* changeText(last.tide, rupiahSize)})`
      : undefined,
  ].filter((part) => part !== undefined)
  return `${sentence} The tide ran ${yield* changeText(moves.tide.in + moves.tide.out, rupiahSize)}${led.length > 0 ? `, ${led.join(" and ")}` : ""}.`
})

function Figures({ moves }: { moves: InvestorTides }) {
  const { tide } = moves
  const crossed = {
    in: moves.stocks.reduce((sum, stock) => sum + stock.crossings.in, 0),
    out: moves.stocks.reduce((sum, stock) => sum + stock.crossings.out, 0),
  }
  const figure = (label: string, value: ReactNode) => (
    <div className="flex flex-col">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="num text-[20px] leading-7 font-semibold">{value}</dd>
    </div>
  )
  const tideFigure = (value: number | undefined) => (
    <Delta value={value} size={rupiahSize} />
  )
  return (
    <dl className="grid grid-cols-2 gap-x-7 gap-y-1 sm:grid-cols-4">
      {figure("In", tideFigure(tide?.in))}
      {figure("Out", tideFigure(tide?.out))}
      {figure("Net tide", tideFigure(tide && tide.in + tide.out))}
      {figure("Crossings", `${crossed.in} in · ${crossed.out} out`)}
    </dl>
  )
}

// A strip bar's half: in above the midline, out below. Past the scale it
// stands full, with a break near its end.
function StripBar({
  value,
  full,
  side,
}: {
  value: number
  full: number
  side: "in" | "out"
}) {
  const past = value > full
  return (
    <span
      data-past={past || undefined}
      className={cn(
        "block w-1/2",
        side === "in"
          ? "bg-up rounded-t-xs data-past:bg-[linear-gradient(to_bottom,var(--color-up)_0_3px,var(--color-surface)_3px_6px,var(--color-up)_6px)]"
          : "bg-down rounded-b-xs data-past:bg-[linear-gradient(to_top,var(--color-down)_0_3px,var(--color-surface)_3px_6px,var(--color-down)_6px)]"
      )}
      style={{ height: `${Math.min(1, value / full) * 100}%` }}
    />
  )
}

const BAR_HEIGHT = 40

function Strip({
  moves,
  onPeriod,
}: {
  moves: InvestorTides
  onPeriod: (period: WibDate) => void
}) {
  const of = KINDS[moves.kind]
  const { strip } = moves
  const full = Effect.runSync(
    stripScale(strip.flatMap(({ tide }) => (tide ? [tide.in, tide.out] : [])))
  )
  // A tick under every fifth bar of a long strip, the last and the selected.
  const every = strip.length > 24 ? 5 : 1
  return (
    <section
      aria-labelledby="tide-strip"
      className={cn(kCard, "flex flex-col gap-2")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="tide-strip" className="text-[15px] font-semibold">
          Tide by period
        </h2>
        <span className="text-[12px] text-muted-foreground">
          Last {strip.length} {of.units}. Pick one to read it.
        </span>
      </div>
      <div
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${Math.max(strip.length, 1)}, minmax(0, 1fr))`,
        }}
      >
        {strip.map(({ period, counts, tide }, index) => {
          const label = Effect.runSync(of.period(period))
          const selected = period === moves.period
          return (
            <button
              key={period}
              type="button"
              aria-pressed={selected}
              aria-label={`${label}: ${
                tide ? `in ${idr(tide.in)}, out ${idr(tide.out)}` : "no closes"
              }, ${counts.new + counts.up + counts.down + counts.transfer + counts.offList} holder moves`}
              onClick={() => onPeriod(period)}
              className={cn(
                "group hover:bg-elevated aria-pressed:border-border-strong aria-pressed:bg-selected flex flex-col rounded-sm border border-transparent py-1",
                kFocus
              )}
            >
              <span
                className={cn(
                  "border-border-strong flex items-end justify-center border-b",
                  !tide &&
                    "mx-[25%] bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--color-border-strong)_4px_5px)]"
                )}
                style={{ height: BAR_HEIGHT }}
              >
                {tide && <StripBar value={tide.in} full={full} side="in" />}
              </span>
              <span
                className={cn(
                  "flex items-start justify-center",
                  !tide &&
                    "mx-[25%] bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--color-border-strong)_4px_5px)]"
                )}
                style={{ height: BAR_HEIGHT }}
              >
                {tide && <StripBar value={-tide.out} full={full} side="out" />}
              </span>
              <span className="num h-4 text-center text-[10.5px] text-muted-foreground group-aria-pressed:text-foreground">
                {index % every === 0 || index === strip.length - 1 || selected
                  ? Effect.runSync(of.tick(period))
                  : ""}
              </span>
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
        <span>
          <i
            aria-hidden
            className="bg-up mr-1 inline-block size-2 rounded-xs"
          />
          In: Up and New holders' value
        </span>
        <span>
          <i
            aria-hidden
            className="bg-down mr-1 inline-block size-2 rounded-xs"
          />
          Out: Down and Off-list holders' value
        </span>
        <span>
          <i
            aria-hidden
            className="mr-1 inline-block size-2 rounded-xs bg-[repeating-linear-gradient(135deg,transparent_0_2px,var(--color-border-strong)_2px_3px)]"
          />
          No closes
        </span>
        <span>A broken bar runs past the scale; its label has the value</span>
      </div>
    </section>
  )
}

interface Picking {
  picked: StockCode | undefined
  onPick: (code: StockCode) => void
  onHover: (code: StockCode | undefined) => void
}

// Each tided stock a tile, its area its tide, green in and red out, deeper
// the larger. Phones get the ranked bars instead.
function TideMap({
  stocks,
  lit,
  picked,
  onPick,
  onHover,
}: Picking & { stocks: ReadonlyArray<StockTide>; lit: StockCode | undefined }) {
  const frame = useRef<HTMLDivElement>(null)
  const size = useSize(frame)
  const tided = stocks.filter((stock) => stock.tide !== undefined)
  const tiles = size
    ? Effect.runSync(
        tideMap(tided, (stock) => stock.tide ?? 0, size.width, size.height)
      )
    : []
  const largest = Math.max(
    1,
    ...tiles.map(({ item, capped }) => (capped ? 0 : Math.abs(item.tide ?? 0)))
  )
  return (
    <div
      ref={frame}
      role="group"
      aria-label="Tide map"
      onPointerLeave={() => onHover(undefined)}
      className={cn("relative max-sm:hidden", tided.length > 0 && "h-110")}
    >
      {tided.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No stock shown has a tide.
        </p>
      ) : (
        tiles.map(({ item, x, y, width, height, capped }) => {
          const tide = item.tide ?? 0
          const depth = Math.round(
            22 + Math.sqrt(Math.min(1, Math.abs(tide) / largest)) * 48
          )
          const roomy = width > 58 && height > 36
          return (
            <button
              key={item.code}
              type="button"
              aria-label={`${item.code} tide ${idr(tide)}${capped ? ", size capped" : ""}`}
              aria-pressed={item.code === picked}
              data-lit={lit === undefined ? undefined : item.code === lit}
              data-capped={capped || undefined}
              onClick={() => onPick(item.code)}
              onPointerEnter={() => onHover(item.code)}
              className={cn(
                "absolute flex flex-col overflow-hidden rounded-xs px-1.5 py-1 text-left transition-[filter] duration-150 aria-pressed:shadow-[inset_0_0_0_2px_var(--color-primary)] data-capped:bg-[repeating-linear-gradient(135deg,transparent_0_10px,rgb(11_20_33/0.12)_10px_12px)] data-[lit=false]:brightness-55 data-[lit=false]:saturate-60",
                kFocus,
                depth > 50 ? "text-canvas" : "text-foreground"
              )}
              style={{
                left: x + 1,
                top: y + 1,
                width: Math.max(0, width - 2),
                height: Math.max(0, height - 2),
                backgroundColor: `color-mix(in oklab, var(--color-${tide > 0 ? "up" : "down"}) ${depth}%, var(--color-surface))`,
              }}
            >
              {roomy ? (
                <>
                  <span className="text-[13px] leading-4 font-semibold">
                    {item.code}
                  </span>
                  <span className="num text-[11.5px] leading-4">
                    {tideText(tide)}
                  </span>
                  {capped && (
                    <span className="mt-auto text-[11px] opacity-85">
                      Size capped at twice the next stock
                    </span>
                  )}
                </>
              ) : (
                width > 34 &&
                height > 18 && (
                  <span className="text-[11px] font-semibold">{item.code}</span>
                )
              )}
            </button>
          )
        })
      )}
    </div>
  )
}

// A phone's tide map: a row per tided stock, ranked by tide, in to the right.
function RankedBars({
  stocks,
  picked,
  onPick,
  onHover,
}: Picking & { stocks: ReadonlyArray<StockTide> }) {
  const tided = stocks
    .filter((stock) => stock.tide !== undefined)
    .sort((a, b) => (b.tide ?? 0) - (a.tide ?? 0))
  const largest = Math.max(1, ...tided.map(({ tide }) => Math.abs(tide ?? 0)))
  return (
    <div className="flex flex-col sm:hidden">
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
              "hover:bg-elevated aria-pressed:bg-selected grid h-6.5 w-full grid-cols-[5ch_minmax(0,1fr)_minmax(0,1fr)_9ch] items-center gap-x-2 rounded-xs px-1.5 text-left",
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
            <span className={cn("num text-right text-[12.5px]", tone(tide))}>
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
  const reasons = (Object.keys(UNTIDED) as ReadonlyArray<Untided>)
    .map((reason) => ({
      reason,
      count: untided.filter((stock) => stock.untided === reason).length,
    }))
    .filter(({ count: each }) => each > 0)
  return (
    <details className="text-[12px] text-muted-foreground">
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
  lit,
  picked,
  onPick,
  onHover,
}: Picking & {
  moves: InvestorTides
  stocks: ReadonlyArray<StockTide>
  lit: StockCode | undefined
}) {
  const of = KINDS[moves.kind]
  const { columns } = of
  const empty =
    moves.against === undefined
      ? `Nothing to compare on the first ${of.unit} parsed.`
      : moves.lines.length === 0
        ? `No holder above ${THRESHOLDS[moves.kind]} moved ${of.at} ${Effect.runSync(of.period(moves.period))}.`
        : "No holder matches. Clear the search or pick All."
  return (
    <div className="overflow-x-auto" onPointerLeave={() => onHover(undefined)}>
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
            bound={linesBound(stocks).filter((bound) => bound > 0).length}
          >
            {(stock, index) => (
              <StockRows
                key={stock.code}
                stock={stock}
                bound={linesBound(stocks)[index] ?? 0}
                moves={moves}
                lit={lit === stock.code}
                picked={picked === stock.code}
                onPick={onPick}
                onHover={onHover}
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
  lit,
  picked,
  onPick,
  onHover,
}: Omit<Picking, "picked"> & {
  stock: StockTide
  moves: InvestorTides
  // The lines the server renders.
  bound: number
  lit: boolean
  picked: boolean
}) {
  const of = KINDS[moves.kind]
  const { search, hash } = Effect.runSync(of.link(moves.period))
  const { crossings } = stock
  return (
    <tbody
      id={rowsId(stock.code)}
      data-stock={stock.code}
      data-lit={lit || undefined}
      data-picked={picked || undefined}
      onPointerEnter={() => onHover(stock.code)}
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
            <OpenInvestorHarborLink
              search={Effect.runSync(
                investorHarborMoveSearch(moves.kind, stock.code, moves.period)
              )}
            />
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
