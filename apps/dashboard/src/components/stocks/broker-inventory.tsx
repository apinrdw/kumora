// The stock page's Broker inventory tab (spec apinrdw/kumora#437, "Dashboard:
// the stock page"; laid out as variant A of spec apinrdw/kumora#925): the
// filter strip of range, measure, investor and plotted-brokers chips over
// the status line and the chart, the Broker summary docked on the plot's
// right edge as its legend, with the Buyers / Sellers / All segments that
// replaced the Net buyers and Net sellers tables (spec apinrdw/kumora#1065),
// all from one read.
import { IconPlus, IconX } from "@tabler/icons-react"
import { type StockCode, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Option, Schema } from "effect"
import {
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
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
import {
  BrokerSummary,
  type PinnedLines,
} from "@/components/stocks/broker-summary"
import { BrokerStatusLine } from "@/components/stocks/broker-status-line"
import { BrokerSummaryDock } from "@/components/stocks/broker-summary-dock"
import { BrokerTag } from "@/components/stocks/broker-tag"
import { Picks } from "@/components/stocks/choice"
import {
  avgLines,
  brokersToDate,
  brokerSummary,
  type DaySpan,
  type Line,
  type LineKey,
  lineOf,
  type NetAxis,
  netsThrough,
  type NetToDate,
  plottedLines,
  plotRow,
  removeLine,
  statusFigures,
  summaryFooter,
  summaryRead,
} from "@/lib/broker-inventory"
import {
  type Chip,
  type ChipGroup,
  type Investor,
  type InventoryWindow,
  type Lens,
  isGroup,
  type Measure,
  RANGE_PRESETS,
  type RangePreset,
  type Scale,
  type Segment,
  type SummarySort,
} from "@/lib/inventory-view"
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
// and its footer, the plotted lines' and the summary's pairs' sums to date,
// and the lines, each in its colour.
const inventoryView = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  chips: ReadonlyArray<Chip>
) {
  const summary = yield* brokerSummary(read, lens)
  const plotted = yield* plottedLines(chips, summary, lens)
  const plottedKeys = new Set(plotted.map(({ line }) => line.key))
  const toDate = yield* brokersToDate(read, lens, [
    ...plotted.map(({ line }) => line),
    ...summary.filter(({ key }) => !plottedKeys.has(key)),
  ])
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
  })) satisfies ReadonlyArray<InventoryLine>
  return {
    summary,
    footer: yield* summaryFooter(read, summary),
    // Each summary row's and plotted line's running net by day, without the
    // other sums `toDate` holds.
    nets: new Map(
      [...toDate].map(([key, { net, firstDay }]): [LineKey, NetToDate] => [
        key,
        { net, firstDay },
      ])
    ),
    // Their Inventory sparklines.
    inventory: new Map(
      [...toDate].map(([key, { net }]): [LineKey, ReadonlyArray<number>] => [
        key,
        net,
      ])
    ),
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
  }
})

// The plotted lines hidden from the chart, their chips kept, and what the
// Broker summary's pinned rows do with them.
function usePinnedLines(
  view: InventoryView,
  chips: ReadonlyArray<Chip>,
  lens: Lens,
  onChips: (chips: ReadonlyArray<Chip>) => void
) {
  const [hidden, setHidden] = useState<ReadonlySet<LineKey>>(new Set())
  // Decision: the Broker summary is the chart's legend; nothing lies over the plot
  // (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
  //
  // A plotted line's summary row hides or shows its line, or stops plotting
  // it: a line a Top 5 chip still plots is hidden.
  const plotted = useMemo(
    (): PinnedLines => ({
      lines: view.lines,
      hidden,
      onHide: (key) => setHidden(Effect.runSync(flip(hidden, key))),
      onRemove: (line) => {
        const removed = Effect.runSync(
          removeLine(chips, line, lens, view.summary)
        )
        const next = new Set(hidden)
        if (removed.hide) next.add(line.key)
        else next.delete(line.key)
        setHidden(next)
        // Always applied: a count can't tell AK from the AK.D left in its
        // place, and the same chips rewrite the URL to itself.
        onChips(removed.chips)
      },
    }),
    [view, hidden, chips, lens, onChips]
  )
  const visible = useMemo(
    () => ({
      ...view,
      lines: view.lines.filter(({ key }) => !hidden.has(key)),
    }),
    [view, hidden]
  )
  // A click on an unplotted row plots it, shown.
  const plot = useCallback(
    (line: Line) => {
      setHidden(Effect.runSync(flip(hidden, line.key, false)))
      onChips(Effect.runSync(plotRow(chips, line, lens)))
    },
    [hidden, chips, lens, onChips]
  )
  return { plotted, visible, plot }
}

// The line a summary row or a line's tag has the pointer, "Avg lines:
// all", neither in the URL, and the Avg lines they show.
function useShownAvg(
  read: BrokerInventoryRead,
  lens: Lens,
  visible: InventoryView,
  selection: DaySpan | undefined
) {
  const [focus, setFocus] = useState<LineKey>()
  const [allAvg, setAllAvg] = useState(false)
  const shown = useMemo(
    () =>
      Effect.runSync(
        shownAvgLines(read, lens, visible, { focus, all: allAvg }, selection)
      ),
    [read, lens, visible, focus, allAvg, selection]
  )
  return { shown, focus, setFocus, allAvg, setAllAvg }
}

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
  order,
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
  // The Broker summary's sort and segment, from the URL.
  order: SummaryOrder
  // How the plotted lines share the chart's height, from the URL.
  scale: Scale
  onScale: (scale: Scale) => void
}) {
  const view = useMemo(
    () => Effect.runSync(inventoryView(read, lens, chips)),
    [read, lens, chips]
  )
  const { plotted, visible, plot } = usePinnedLines(view, chips, lens, onChips)
  const { shown, focus, setFocus, allAvg, setAllAvg } = useShownAvg(
    read,
    lens,
    visible,
    selection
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
        <ChartAndSummary
          code={code}
          read={read}
          view={visible}
          netAxis={{ measure: lens.measure, scale }}
          selection={selection}
          onSelection={onSelection}
          avgLines={shown}
          focus={{ key: focus, set: setFocus }}
          summary={(marked) => (
            // Over what `summaryRead` picks: the marked day, else the drag
            // selection, else the Range.
            <DockedSummary
              read={read}
              lens={lens}
              view={view}
              marked={marked}
              selection={selection}
              plotted={plotted}
              onPlot={plot}
              onFocus={setFocus}
              {...order}
            />
          )}
        >
          {strip}
        </ChartAndSummary>
      )}
    </section>
  )
}

// The docked Broker summary over what it reads (`summaryRead`), its
// segments split by that, its sparklines the Range's with the marked day
// and the drag selection on them, its heading naming the days it reads,
// and each row's running net through the marked day. The plotted lines and
// a row click's chips stay the Range's. It draws a row a pair, so its
// props keep their identity while the pointer moves within one day or over
// its own rows, and the memo skips it.
const DockedSummary = memo(function DockedSummary({
  read,
  lens,
  view,
  marked: day,
  selection,
  ...props
}: {
  read: BrokerInventoryRead
  lens: Lens
  view: InventoryView
  // The axis day the chart marks, hovered or pinned.
  marked: number | undefined
  selection: DaySpan | undefined
} & Omit<
  ComponentProps<typeof BrokerSummary>,
  "figures" | "measure" | "running" | "period" | "inventory"
>) {
  const { summary, footer, nets } = view
  const figures = useMemo(() => {
    const range = { rows: summary, footer }
    return {
      ...Effect.runSync(
        summaryRead(read, lens, range, { marked: day, selection })
      ),
      range: summary,
    }
  }, [read, lens, summary, footer, day, selection])
  const running = useMemo(
    () =>
      day === undefined ? undefined : Effect.runSync(netsThrough(nets, day)),
    [nets, day]
  )
  const period = Effect.runSync(
    periodLabel(read, day === undefined ? selection : [day, day])
  )
  return (
    <BrokerSummary
      {...props}
      figures={figures}
      inventory={{ values: view.inventory, marked: day, selection }}
      measure={lens.measure}
      running={running}
      period={
        period !== undefined && (
          <span className="text-[12px] font-semibold">{period}</span>
        )
      }
    />
  )
})

// The days the Broker summary reads, when not the Range: one day, `Tue,
// Nov 3`, or a span, `Nov 3 – Nov 14`.
const periodLabel = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  span: DaySpan | undefined
) {
  const [from, to] =
    span === undefined ? [] : [read.days[span[0]], read.days[span[1]]]
  if (from === undefined || to === undefined) return undefined
  if (from === to) return yield* dayLabel(from)
  return `${yield* shortDay(from)} – ${yield* shortDay(to)}`
})

// A filter's small caps label over its control.
function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[12px] font-medium tracking-[0.04em] text-muted-foreground uppercase">
        {label}
      </span>
      {children}
    </div>
  )
}

// The data filters, the Range with the days it covers, the Measure, the
// Investor and the plotted-brokers chips, then the view switches, the Scale
// and "Avg lines: all", over the chart.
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
              className={TARGET}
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
            className={TARGET}
            onPick={(measure) => onLens({ ...lens, measure })}
          />
        </Field>
        <Field label="Investor">
          <Picks
            label="Investor"
            options={INVESTORS}
            value={lens.investor}
            className={TARGET}
            onPick={(investor) => onLens({ ...lens, investor })}
          />
        </Field>
        <Field label="Brokers plotted">
          <Chips chips={chips} colors={colors} onChips={onChips} />
        </Field>
        {/* The view switches, apart from the data filters: at the row's end
            while it holds them, under the filters once they wrap. */}
        <div className="flex flex-wrap items-end gap-x-3 gap-y-3 @min-[37.5rem]/inventory:ml-auto">
          <Field label="Scale">
            <Picks
              label="Scale"
              options={SCALES}
              value={scale}
              onPick={onScale}
              className={TARGET}
            />
          </Field>
          <AllAvgSwitch on={allAvg} onSwitch={onAllAvg} />
        </div>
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

// The Broker summary's sort, none for the default order, and its segment,
// and what changes each.
interface SummaryOrder {
  readonly sort: SummarySort | undefined
  readonly onSort: (sort: SummarySort) => void
  readonly segment: Segment
  readonly onSegment: (segment: Segment) => void
}

// `keys` with `key` in it or out of it: flipped, unless `into` says which.
const flip = (
  keys: ReadonlySet<LineKey>,
  key: LineKey,
  into = !keys.has(key)
) =>
  Effect.sync(() => {
    const next = new Set(keys)
    if (into) next.add(key)
    else next.delete(key)
    return next
  })

// The Avg lines shown over `selection`, else the Range: every shown
// plotted line's with "Avg lines: all", and the focused line's, plotted or
// not. A line not plotted draws in the text's colour.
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
// Broker summary, and the chart, the Broker summary docked on its right
// edge (under it below 1100px) and the library's credit under them, in one
// card.
function ChartAndSummary({
  code,
  read,
  view,
  netAxis,
  selection,
  onSelection,
  avgLines: shownAvg,
  focus,
  summary,
  children,
}: {
  code: StockCode
  read: BrokerInventoryRead
  view: InventoryView
  // The Measure the net axis plots, and how the lines share its height.
  netAxis: NetAxis
  selection: DaySpan | undefined
  onSelection: (span: DaySpan | undefined) => void
  // The Avg lines shown, and the focused broker and how a line's tag sets it.
  avgLines: ReadonlyArray<ShownAvgLine>
  focus: {
    readonly key: LineKey | undefined
    readonly set: (key: LineKey | undefined) => void
  }
  // The Broker summary, given the marked day.
  summary: (marked: number | undefined) => ReactNode
  // The filter strip.
  children: ReactNode
}) {
  // The hovered and the pinned day, each of the read it indexes, so a new
  // read drops them. The hovered day wins (spec apinrdw/kumora#1065, "What
  // the summary reads"): off the plot, the pinned day returns.
  const [hovered, setHovered] = useState<DayOf>()
  const [pin, setPin] = useState<DayOf>()
  const pinned = pin?.read === read ? pin.day : undefined
  const marked = (hovered?.read === read ? hovered.day : undefined) ?? pinned
  // Whether the marked day is the pinned one.
  const showsPin = marked !== undefined && marked === pinned
  // Escape undoes the last thing marked: the pinned day, then the selection.
  const selected = selection !== undefined
  useEffect(() => {
    if (pinned === undefined && !selected) return
    const clear = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (pinned === undefined) onSelection(undefined)
      else setPin(undefined)
    }
    document.addEventListener("keydown", clear)
    return () => document.removeEventListener("keydown", clear)
  }, [pinned, selected, onSelection])
  const status = useMemo(
    () => Effect.runSync(statusFigures(read, { marked, selection })),
    [read, marked, selection]
  )
  return (
    <div className={cn(kCard, "flex min-w-0 flex-col gap-3")}>
      {children}
      <BrokerStatusLine
        code={code}
        status={status}
        pinned={showsPin}
        onUnpin={() => setPin(undefined)}
        onClearSelection={() => onSelection(undefined)}
      />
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
            pinned={showsPin}
            selection={selection}
            onHover={(day) =>
              // Every move tells its day: the same one keeps its object, so
              // nothing under this is drawn again.
              setHovered((held) =>
                day === undefined
                  ? undefined
                  : held?.read === read && held.day === day
                    ? held
                    : { read, day }
              )
            }
            onPin={(day) =>
              setPin(pinned === undefined ? { read, day } : undefined)
            }
            onSelect={onSelection}
            avgLines={shownAvg}
            exDates={read.exDates}
            focus={focus.key}
            onFocus={focus.set}
          />
        }
        summary={summary(marked)}
      />
      {/* Decision: the logo is hidden only where ChartCredit is shown
            (apps/dashboard/docs/adr/0175-a-chart-hides-the-library-logo-only-under-chartcredit.md) */}
      <ChartCredit />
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

// A toolbar target's height: 30 px, so it reads and takes a click on a
// 5120 px screen as on a laptop.
const TARGET = "h-[30px]"

const chipClass =
  "inline-flex h-[30px] items-center gap-1.5 rounded-full border border-strong bg-surface pr-1 pl-3 text-[13px] whitespace-nowrap"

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
                "hover:bg-elevated grid size-[22px] place-items-center rounded-full text-muted-foreground hover:text-foreground",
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
