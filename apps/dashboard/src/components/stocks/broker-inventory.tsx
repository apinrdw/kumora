// The stock page's Broker inventory tab (spec apinrdw/kumora#437, "Dashboard:
// the stock page"; laid out as variant A of spec apinrdw/kumora#925): the
// filter strip of range, measure, investor and plotted-brokers chips over
// the status line and the chart, its legend on the plot (the hovered day, the drag selection or
// the Range) and its Net buy / Net sell key under it, the Broker summary
// docked on the plot's right edge, and the Net buyers and Net sellers under
// the chart, all from one read.
import { IconPlus, IconX } from "@tabler/icons-react"
import { type StockCode, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Option, Schema } from "effect"
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react"

import { KInput } from "@/components/k/input"
import { ChartCredit } from "@/components/k/chart-credit"
import { kCard, kFocus } from "@/components/k/styles"
import {
  BrokerInventoryChart,
  type InventoryLine,
  type ShownAvgLine,
} from "@/components/stocks/broker-inventory-chart"
import { BrokerInventoryLegend } from "@/components/stocks/broker-inventory-legend"
import { BrokerSummary } from "@/components/stocks/broker-summary"
import { BrokerStatusLine } from "@/components/stocks/broker-status-line"
import { BrokerSummaryDock } from "@/components/stocks/broker-summary-dock"
import { BrokerTag } from "@/components/stocks/broker-tag"
import { Picks } from "@/components/stocks/choice"
import { NetTables } from "@/components/stocks/net-tables"
import {
  avgLines,
  brokersToDate,
  brokerSummary,
  daySummary,
  type Chip,
  type ChipGroup,
  type DaySpan,
  type Investor,
  type InventoryWindow,
  type Lens,
  type Line,
  type LineKey,
  type SummaryRow,
  type SummarySort,
  isGroup,
  legendFigures,
  lineOf,
  type Measure,
  type NetAxis,
  plottedLines,
  pressedRows,
  RANGE_PRESETS,
  type RangePreset,
  type Scale,
  statusFigures,
  summaryFooter,
  toggleRow,
} from "@/lib/broker-inventory"
import { count, dayLabel, shortDay } from "@/lib/format"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

// Each group's line colours, by rank.
const GROUP_COLORS = {
  buy: [
    "var(--semantic-up)",
    "var(--investor-sc)",
    "var(--investor-mf)",
    "var(--investor-fd)",
    "var(--investor-is)",
  ],
  sell: [
    "var(--semantic-down)",
    "var(--investor-cp)",
    "var(--investor-ib)",
    "var(--investor-pf)",
    "var(--investor-ot)",
  ],
} satisfies Record<ChipGroup, ReadonlyArray<string>>
// Single brokers' line colours, by their order among the lines single
// chips plot.
const SINGLE_COLORS = [
  "var(--semantic-info)",
  "var(--chart-vwap)",
  "var(--semantic-warning)",
  "var(--chart-imbalance-buy)",
  "var(--chart-imbalance-sell)",
  "var(--investor-id)",
  "var(--chart-vwap-band-2)",
  "var(--text-primary)",
]

const GROUPS = [
  { chip: "buy", label: "Top 5 net buy" },
  { chip: "sell", label: "Top 5 net sell" },
] as const

type RangeChoice = RangePreset | "custom"

// An axis day of the read it was picked on.
interface DayOf {
  readonly read: BrokerInventoryRead
  readonly day: number
}

// The axis day the chart marks, hovered or pinned, and how to unpin it.
interface MarkedDay {
  readonly day: number
  readonly pinned: boolean
  readonly unpin: () => void
}

const RANGES: ReadonlyArray<{ value: RangeChoice; label: string }> = [
  ...RANGE_PRESETS.map((preset) => ({ value: preset, label: preset })),
  { value: "custom", label: "Custom" },
]

const MEASURES: ReadonlyArray<{ value: Measure; label: string }> = [
  { value: "lots", label: "Net lots" },
  { value: "value", label: "Net value" },
]

const INVESTORS: ReadonlyArray<{ value: Investor; label: string }> = [
  { value: "all", label: "All" },
  { value: "foreign", label: "Foreign" },
  { value: "domestic", label: "Domestic" },
]

const SCALES: ReadonlyArray<{ value: Scale; label: string }> = [
  { value: "own", label: "Own range" },
  { value: "shared", label: "Shared" },
]

const decodeDate = Schema.decodeUnknownOption(WibDate)

// Everything the tab shows under `lens` with `chips` plotted: the summary
// and its footer, the plotted lines' sums to date, and the lines, each a
// colour and a side of the legend.
const inventoryView = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  chips: ReadonlyArray<Chip>
) {
  const summary = yield* brokerSummary(read, lens)
  const plotted = yield* plottedLines(chips, summary, lens)
  const toDate = yield* brokersToDate(
    read,
    lens,
    plotted.map(({ line }) => line)
  )
  const netOf = new Map<LineKey, number>(
    summary.map(({ key, net }) => [key, net])
  )
  const singleLines = plotted.filter(({ chip }) => !isGroup(chip))
  const lines = plotted.map(({ line, chip, rank }) => ({
    ...line,
    color:
      (isGroup(chip)
        ? GROUP_COLORS[chip][rank]
        : SINGLE_COLORS[
            singleLines.findIndex((each) => each.line.key === line.key) %
              SINGLE_COLORS.length
          ]) ?? "currentColor",
    values: toDate.get(line.key)?.net ?? [],
    // The legend's side: a line that didn't trade is under Net buy.
    buyer: (netOf.get(line.key) ?? 0) >= 0,
  })) satisfies ReadonlyArray<InventoryLine & { buyer: boolean }>
  return {
    summary,
    footer: yield* summaryFooter(read, summary),
    toDate,
    lines,
    colors: new Map<LineKey, string>(
      lines.map(({ key, color }) => [key, color])
    ),
    // Each single chip's lines' colours: a broker code's, one a type.
    chipColors: new Map(
      chips.map((chip) => [
        chip,
        lines
          .filter(({ key, broker }) => key === chip || broker === chip)
          .map(({ color }) => color),
      ])
    ),
    pressed: yield* pressedRows(chips, summary),
  }
})

export function BrokerInventory({
  code,
  read,
  window,
  lens,
  chips,
  selection,
  onWindow,
  onLens,
  onChips,
  onSelection,
  sort,
  onSort,
  scale,
  onScale,
}: {
  code: StockCode
  read: BrokerInventoryRead
  window: InventoryWindow
  lens: Lens
  chips: ReadonlyArray<Chip>
  // The drag selection's axis days, from the URL.
  selection: DaySpan | undefined
  onWindow: (window: InventoryWindow) => void
  onLens: (lens: Lens) => void
  onChips: (chips: ReadonlyArray<Chip>) => void
  onSelection: (span: DaySpan | undefined) => void
  // The Broker summary's sort, from the URL.
  sort: SummarySort
  onSort: (sort: SummarySort) => void
  // How the plotted lines share the chart's height, from the URL.
  scale: Scale
  onScale: (scale: Scale) => void
}) {
  const view = useMemo(
    () => Effect.runSync(inventoryView(read, lens, chips)),
    [read, lens, chips]
  )
  const toggle = (row: SummaryRow) =>
    onChips(Effect.runSync(toggleRow(chips, row, lens, view.summary)))
  // The line a summary row, a legend row or a line's tag has the pointer,
  // and "Avg lines: all": neither is in the URL.
  const [focus, setFocus] = useState<LineKey>()
  const [allAvg, setAllAvg] = useState(false)
  const shown = useMemo(
    () =>
      Effect.runSync(
        shownAvgLines(read, lens, view, { focus, all: allAvg }, selection)
      ),
    [read, lens, view, focus, allAvg, selection]
  )
  const strip = (
    <FilterStrip
      read={read}
      window={window}
      lens={lens}
      chips={chips}
      colors={view.chipColors}
      onWindow={onWindow}
      onLens={onLens}
      onChips={onChips}
      allAvg={allAvg}
      onAllAvg={setAllAvg}
      scale={scale}
      onScale={onScale}
    />
  )
  return (
    // Its columns follow its own width, not the viewport's, so the sidebar's
    // width never shifts the breakpoints.
    <section
      aria-labelledby="broker-inventory"
      className="@container/inventory flex min-w-0 flex-col gap-3.5"
    >
      <h2 id="broker-inventory" className="sr-only">
        Broker inventory
      </h2>
      {read.days.length === 0 ? (
        <div className={cn(kCard, "flex flex-col gap-3")}>
          {strip}
          <p className="text-muted-foreground">
            No broker inventory for {code} in this range yet.
          </p>
        </div>
      ) : (
        <ChartAndLegend
          code={code}
          read={read}
          view={view}
          netAxis={{ measure: lens.measure, scale }}
          selection={selection}
          onSelection={onSelection}
          avgLines={shown}
          onFocus={setFocus}
          summary={(collapse, marked) => (
            // Over the marked day, else the Range; never the drag selection.
            <DockedSummary
              read={read}
              lens={lens}
              view={view}
              marked={marked}
              colors={view.colors}
              pressed={view.pressed}
              onToggle={toggle}
              onFocus={setFocus}
              sort={sort}
              onSort={onSort}
              action={collapse}
            />
          )}
          netTables={
            <NetTables
              read={read}
              lens={lens}
              summary={view.summary}
              colors={view.colors}
              pressed={view.pressed}
              onToggle={toggle}
            />
          }
        >
          {strip}
        </ChartAndLegend>
      )}
    </section>
  )
}

// The docked Broker summary: the marked day's rows and footer, else the
// Range's. The plotted lines and a row click's chips stay the Range's.
function DockedSummary({
  read,
  lens,
  view,
  marked,
  ...props
}: {
  read: BrokerInventoryRead
  lens: Lens
  view: InventoryView
  marked: MarkedDay | undefined
} & Omit<
  ComponentProps<typeof BrokerSummary>,
  "rows" | "footer" | "measure" | "period"
>) {
  const day = marked?.day
  const { summary, footer } = view
  const figures = useMemo(
    () =>
      day === undefined
        ? { rows: summary, footer }
        : Effect.runSync(daySummary(read, lens, day)),
    [read, lens, summary, footer, day]
  )
  const date = day === undefined ? undefined : read.days[day]
  return (
    <BrokerSummary
      {...props}
      rows={figures.rows}
      footer={figures.footer}
      measure={lens.measure}
      period={
        marked !== undefined &&
        date !== undefined && (
          <span className="flex items-baseline gap-2 text-[12px]">
            <span className="font-semibold">
              {Effect.runSync(dayLabel(date))}
            </span>
            {marked.pinned && (
              <button
                type="button"
                onClick={marked.unpin}
                aria-label="Show the Range in the Broker summary"
                className={cn(
                  "hover:bg-elevated rounded-sm px-1 text-muted-foreground underline underline-offset-2 hover:text-foreground",
                  kFocus
                )}
              >
                Range
              </button>
            )}
          </span>
        )
      }
    />
  )
}

// A filter's small caps label over its control.
function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[11px] font-medium tracking-[0.04em] text-muted-foreground uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

// The Range, with the days it covers, the Measure, the Investor, the
// plotted-brokers chips and the Scale, over the chart.
function FilterStrip({
  read,
  window,
  lens,
  chips,
  colors,
  onWindow,
  onLens,
  onChips,
  allAvg,
  onAllAvg,
  scale,
  onScale,
}: {
  read: BrokerInventoryRead
  window: InventoryWindow
  lens: Lens
  chips: ReadonlyArray<Chip>
  colors: ReadonlyMap<Chip, ReadonlyArray<string>>
  onWindow: (window: InventoryWindow) => void
  onLens: (lens: Lens) => void
  onChips: (chips: ReadonlyArray<Chip>) => void
  // "Avg lines: all": every plotted line's Avg lines on the price axis.
  allAvg: boolean
  onAllAvg: (all: boolean) => void
  scale: Scale
  onScale: (scale: Scale) => void
}) {
  const choice: RangeChoice = "range" in window ? window.range : "custom"
  // A picked date that parses, From kept before To.
  const pickDate = (end: "from" | "to", value: string) => {
    const date = decodeDate(value)
    if (Option.isNone(date)) return
    const from = end === "from" ? date.value : read.from
    const to = end === "to" ? date.value : read.to
    onWindow(from <= to ? { from, to } : { from: date.value, to: date.value })
  }
  return (
    <div className="flex flex-col gap-2 border-b border-border pb-3">
      <div className="flex flex-wrap items-start gap-x-7 gap-y-3">
        <Field
          label={
            <>
              Range
              <span className="num ml-1.5 font-normal tracking-normal normal-case">
                {Effect.runSync(rangeSpan(read))}
              </span>
            </>
          }
        >
          <div className="flex flex-wrap items-end gap-2">
            <Picks
              label="Range"
              options={RANGES}
              value={choice}
              onPick={(next) =>
                onWindow(
                  next === "custom"
                    ? { from: read.from, to: read.to }
                    : { range: next }
                )
              }
            />
            {choice === "custom" && (
              <>
                <KInput
                  label="From"
                  type="date"
                  value={read.from}
                  min={read.earliest}
                  max={read.to}
                  onChange={(event) => pickDate("from", event.target.value)}
                  className="w-36"
                />
                <KInput
                  label="To"
                  type="date"
                  value={read.to}
                  min={read.from}
                  onChange={(event) => pickDate("to", event.target.value)}
                  className="w-36"
                />
              </>
            )}
          </div>
        </Field>
        <Field label="Measure">
          <Picks
            label="Measure"
            options={MEASURES}
            value={lens.measure}
            onPick={(measure) => onLens({ ...lens, measure })}
          />
        </Field>
        <Field label="Investor">
          <Picks
            label="Investor"
            options={INVESTORS}
            value={lens.investor}
            onPick={(investor) => onLens({ ...lens, investor })}
          />
        </Field>
        <Field label="Brokers plotted">
          <div className="flex flex-wrap items-center gap-2">
            <Chips chips={chips} colors={colors} onChips={onChips} />
            <AllAvgSwitch on={allAvg} onSwitch={onAllAvg} />
          </div>
        </Field>
        <Field label="Scale">
          <Picks
            label="Scale"
            options={SCALES}
            value={scale}
            onPick={onScale}
          />
        </Field>
      </div>
      {read.pending !== undefined && (
        <p className="text-warning text-[12px]">
          Today ({Effect.runSync(dayLabel(read.pending))}) is pending: broker
          codes arrive after the close.
        </p>
      )}
    </div>
  )
}

// "Sep 3 – Dec 2, 2026 · 63 trading days": the read's first and last days,
// and the trading days its axis holds, gaps included.
const rangeSpan = Effect.fnUntraced(function* (read: BrokerInventoryRead) {
  const days = yield* count(read.days.length, "trading day", "trading days")
  return `${yield* shortDay(read.from)} – ${yield* shortDay(read.to)}, ${read.to.slice(0, 4)} · ${days}`
})

type InventoryView = Effect.Success<ReturnType<typeof inventoryView>>

// The Avg lines shown over `selection`, else the Range: every plotted
// line's with "Avg lines: all", and the focused line's, plotted or not. A
// line not plotted draws in the text's colour.
const shownAvgLines = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  view: InventoryView,
  shown: { readonly focus: LineKey | undefined; readonly all: boolean },
  selection: DaySpan | undefined
) {
  const lines: Array<Line> = shown.all ? [...view.lines] : []
  if (
    shown.focus !== undefined &&
    !lines.some(({ key }) => key === shown.focus)
  )
    lines.push(yield* lineOf(shown.focus))
  const toDate = yield* brokersToDate(read, lens, lines)
  return (yield* avgLines(read, toDate, selection)).map(
    (line): ShownAvgLine => ({
      ...line,
      color: view.colors.get(line.key) ?? "var(--text-primary)",
    })
  )
})

// Variant A: the filter strip, the status line across the chart and the
// Broker summary, and the chart, its legend on the plot, the
// Broker summary docked on its right edge and its Net buy / Net sell key
// and the library's credit under it, in one card, the Net buyers and Net sellers tables under that.
function ChartAndLegend({
  code,
  read,
  view,
  netAxis,
  selection,
  onSelection,
  avgLines: shownAvg,
  onFocus,
  summary,
  netTables,
  children,
}: {
  code: StockCode
  read: BrokerInventoryRead
  view: InventoryView
  // The Measure the net axis plots, and how the lines share its height.
  netAxis: NetAxis
  selection: DaySpan | undefined
  onSelection: (span: DaySpan | undefined) => void
  // The Avg lines shown, and the line a legend row or tag has the pointer.
  avgLines: ReadonlyArray<ShownAvgLine>
  onFocus: (key: LineKey | undefined) => void
  // The Broker summary, given its dock's collapse button and the marked day.
  summary: (collapse: ReactNode, marked: MarkedDay | undefined) => ReactNode
  // The Net buyers and Net sellers tables.
  netTables: ReactNode
  // The filter strip.
  children: ReactNode
}) {
  // The hovered and the pinned day, each of the read it indexes, so a new
  // read drops them.
  const [hovered, setHovered] = useState<DayOf>()
  const [pin, setPin] = useState<DayOf>()
  const pinned = pin?.read === read ? pin.day : undefined
  const marked = pinned ?? (hovered?.read === read ? hovered.day : undefined)
  useEffect(() => {
    if (pinned === undefined) return
    const unpin = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPin(undefined)
    }
    document.addEventListener("keydown", unpin)
    return () => document.removeEventListener("keydown", unpin)
  }, [pinned])
  const legend = useMemo(
    () =>
      Effect.runSync(legendFigures(read, view.toDate, { marked, selection })),
    [read, view, marked, selection]
  )
  const status = useMemo(
    () => Effect.runSync(statusFigures(read, { marked })),
    [read, marked]
  )
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <div className={cn(kCard, "flex min-w-0 flex-col gap-3")}>
        {children}
        <BrokerStatusLine
          code={code}
          status={status}
          pinned={pinned !== undefined}
          onUnpin={() => setPin(undefined)}
        />
        {/* Decision: the rail folds into the chart's legend
            (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md) */}
        <BrokerSummaryDock
          plot={
            <BrokerInventoryChart
              code={code}
              days={read.days}
              range={[read.from, read.to]}
              built={read.built}
              candles={read.candles}
              lines={view.lines}
              netAxis={netAxis}
              marked={marked}
              pinned={pinned !== undefined}
              selection={selection}
              onHover={(day) =>
                setHovered(day === undefined ? undefined : { read, day })
              }
              onPin={(day) =>
                setPin(pinned === undefined ? { read, day } : undefined)
              }
              onSelect={onSelection}
              avgLines={shownAvg}
              onFocus={onFocus}
              legend={
                <BrokerInventoryLegend
                  code={code}
                  legend={legend}
                  lines={view.lines}
                  measure={netAxis.measure}
                  pinned={pinned !== undefined}
                  onClear={() => onSelection(undefined)}
                  onFocus={onFocus}
                />
              }
            />
          }
          summary={(collapse) =>
            summary(
              collapse,
              marked === undefined
                ? undefined
                : {
                    day: marked,
                    pinned: pinned !== undefined,
                    unpin: () => setPin(undefined),
                  }
            )
          }
        />
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px]">
          <Legend
            label="Net buy"
            lines={view.lines.filter(({ buyer }) => buyer)}
          />
          <Legend
            label="Net sell"
            lines={view.lines.filter(({ buyer }) => !buyer)}
          />
        </div>
        {/* Decision: the logo is hidden only where ChartCredit is shown
            (apps/dashboard/docs/adr/0175-a-chart-hides-the-library-logo-only-under-chartcredit.md) */}
        <ChartCredit />
      </div>
      {netTables}
    </div>
  )
}

// "Avg lines: all", a switch beside the chips.
function AllAvgSwitch({
  on,
  onSwitch,
}: {
  on: boolean
  onSwitch: (on: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onSwitch(!on)}
      className={cn(
        chipClass,
        "hover:bg-elevated pr-3 pl-2",
        on ? "border-primary text-primary" : "text-muted-foreground",
        kFocus
      )}
    >
      <span
        aria-hidden
        className={cn(
          "w-3 border-t border-dashed",
          on ? "border-primary" : "border-muted-foreground"
        )}
      />
      Avg lines: all
    </button>
  )
}

const chipClass =
  "inline-flex h-7 items-center gap-1.5 rounded-full border border-strong bg-surface pr-1 pl-3 text-[13px] whitespace-nowrap"

// A chip's name: a group's label, a broker code, or a pair's code and type.
const chipLabel = (chip: Chip) =>
  Effect.gen(function* () {
    if (isGroup(chip))
      return GROUPS.find((each) => each.chip === chip)?.label ?? chip
    const { broker, investorType } = yield* lineOf(chip)
    return investorType === undefined ? broker : `${broker} [${investorType}]`
  })

// The plotted-brokers chips, each with an ✕, and an add chip for each
// group not shown. A single broker's chip has a dot for each line it plots.
function Chips({
  chips,
  colors,
  onChips,
}: {
  chips: ReadonlyArray<Chip>
  colors: ReadonlyMap<Chip, ReadonlyArray<string>>
  onChips: (chips: ReadonlyArray<Chip>) => void
}) {
  const missing = GROUPS.filter(({ chip }) => !chips.includes(chip))
  return (
    <ul aria-label="Plotted brokers" className="flex flex-wrap gap-2">
      {chips.map((chip) => {
        const label = Effect.runSync(chipLabel(chip))
        const single = isGroup(chip) ? undefined : Effect.runSync(lineOf(chip))
        return (
          <li key={chip} className={chipClass}>
            {(colors.get(chip) ?? []).map((color, line) => (
              <span
                key={line}
                aria-hidden
                style={{ background: color }}
                className="size-2 rounded-full"
              />
            ))}
            {single === undefined ? (
              label
            ) : (
              <BrokerTag
                broker={single.broker}
                investorType={single.investorType}
              />
            )}
            <button
              type="button"
              aria-label={`Remove ${label}`}
              onClick={() => onChips(chips.filter((other) => other !== chip))}
              className={cn(
                "hover:bg-elevated grid size-5 place-items-center rounded-full text-muted-foreground hover:text-foreground",
                kFocus
              )}
            >
              <IconX aria-hidden stroke={1.75} className="size-3.5" />
            </button>
          </li>
        )
      })}
      {missing.map(({ chip, label }) => (
        <li key={chip}>
          <button
            type="button"
            onClick={() => onChips([...chips, chip])}
            className={cn(
              chipClass,
              "hover:bg-elevated border-dashed pr-3 pl-2 text-muted-foreground hover:text-foreground",
              kFocus
            )}
          >
            <IconPlus aria-hidden stroke={1.75} className="size-3.5" />
            {label}
          </button>
        </li>
      ))}
    </ul>
  )
}

// One side of the legend: its lines, each by its colour.
function Legend({
  label,
  lines,
}: {
  label: string
  lines: ReadonlyArray<InventoryLine>
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-muted-foreground">{label}</span>
      <ul aria-label={label} className="flex flex-wrap gap-x-3 gap-y-1">
        {lines.map(({ key, broker, investorType, color }) => (
          <li key={key} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              style={{ background: color }}
              className="size-2 rounded-full"
            />
            <BrokerTag broker={broker} investorType={investorType} />
          </li>
        ))}
        {lines.length === 0 && <li className="text-muted-foreground">–</li>}
      </ul>
    </div>
  )
}
