// The Broker inventory tab's Broker summary (spec apinrdw/kumora#437,
// "Broker summary"; sortable as in spec apinrdw/kumora#925): every broker
// code and investor type that traded the code in the range, or on the day
// the chart marks (apinrdw/kumora#949), by net unless a header sorts it.
// It is the chart's legend too (spec apinrdw/kumora#1065, "Broker summary
// as legend"): each plotted line is pinned on top in plotted order, in its
// colour, with a control to hide or show its line and one to stop plotting
// it. A click on any other row plots it. Its Buyers / Sellers / All
// segments split the rows by the net it reads, and each row's Inventory
// sparkline draws its broker inventory over the range. Its columns are
// compact until the dock is 600px wide (spec apinrdw/kumora#1065, "Columns").
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { IconEye, IconEyeOff, IconX } from "@tabler/icons-react"
import { type ReactNode, useMemo } from "react"

import { SortButton } from "@/components/k/data-table"
import { kFocus } from "@/components/k/styles"
import { BrokerTag } from "@/components/stocks/broker-tag"
import { Picks } from "@/components/stocks/choice"
import {
  type DayFocus,
  type DaySpan,
  type Line,
  type LineKey,
  lineName,
  nextSummarySort,
  pinSummary,
  type ShownColumn,
  summaryColumns,
  type SummaryFooter,
  type SummaryRow,
} from "@/lib/broker-inventory"
import type {
  Measure,
  Segment,
  SummaryColumn,
  SummarySort,
} from "@/lib/inventory-view"
import {
  compact,
  compactIdr,
  count,
  lots,
  plain,
  rupiah,
  SIGN_INK,
  sign,
  toneClass,
} from "@/lib/format"

/** +1,250 lots or −Rp1.23 B */
export const netCell = Effect.fnUntraced(function* (
  net: number,
  measure: Measure
) {
  return measure === "lots"
    ? (yield* sign(net)) + (yield* lots(Math.abs(net)))
    : yield* compactIdr(net)
})

// A Net column's header, by the Measure.
const netHeader = (measure: Measure) =>
  Effect.succeed(measure === "lots" ? "Net lots" : "Net value")

const averageCell = (average: number | undefined) =>
  average === undefined ? Effect.succeed("–") : plain(average)

// The footer's line: what the figures cover.
const footerLine = Effect.fnUntraced(function* (footer: SummaryFooter) {
  return [
    yield* count(footer.brokers, "broker", "brokers"),
    `${yield* compact(footer.lots)} lots traded`,
    `${yield* compact(footer.trades)} trades counted`,
    "regular board + auction matches",
    ...(footer.missingTrades === 0
      ? []
      : [`${yield* count(footer.missingTrades, "trade", "trades")} missing`]),
    `${yield* count(footer.gapDays, "gap day", "gap days")} skipped`,
  ].join(" · ")
})

// Each column's header; Net's follows the Measure.
const LABELS: Readonly<Record<ShownColumn, string>> = {
  broker: "Broker",
  inventory: "Inventory",
  net: "Net",
  runningNet: "Running net",
  buyLots: "Buy lots",
  buyValue: "Buy value",
  avgBuy: "Avg buy",
  sellLots: "Sell lots",
  sellValue: "Sell value",
  avgSell: "Avg sell",
  freq: "Freq",
}

// A column shown only once the dock is 600px wide.
const WIDE_ONLY = "hidden @min-[37.5rem]/dock:table-cell"

// The columns, each with whether it waits for a wide dock. Every column is
// rendered, and the dock's width shows or hides the wide ones in CSS, so
// a drag never re-renders the table.
const columnsOf = Effect.fnUntraced(function* (
  measure: Measure,
  marked: boolean
) {
  const narrow = yield* summaryColumns(measure, { wide: false, marked })
  return (yield* summaryColumns(measure, { wide: true, marked })).map(
    (column) => ({ column, wide: !narrow.includes(column) })
  )
})

type Column = {
  readonly column: ShownColumn
  readonly wide: boolean
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const

// A header that sorts its column, and flips the sort when it already does.
function SortHeader({
  column,
  wide,
  label,
  sort,
  onSort,
}: {
  column: SummaryColumn
  wide: boolean
  label: string
  sort: SummarySort | undefined
  onSort: (sort: SummarySort) => void
}) {
  const dir = sort?.column === column ? sort.dir : undefined
  return (
    <th
      scope="col"
      aria-sort={dir === undefined ? "none" : ARIA_SORT[dir]}
      className={cn(dir !== undefined && "text-foreground", wide && WIDE_ONLY)}
    >
      <SortButton
        label={label}
        align={column === "broker" ? "left" : "right"}
        dir={dir}
        onClick={() => onSort(Effect.runSync(nextSummarySort(sort, column)))}
      />
    </th>
  )
}

// The plotted lines, pinned on top, and what their rows' controls do.
export interface PinnedLines {
  // In plotted order, each with its colour.
  readonly lines: ReadonlyArray<Line & { readonly color: string }>
  readonly hidden: ReadonlySet<LineKey>
  // Hides a shown line, or shows a hidden one.
  readonly onHide: (key: LineKey) => void
  readonly onRemove: (line: Line) => void
}

// A figure cell's text, and its tone where its sign colours it.
interface Shown {
  readonly text: string
  readonly tone?: string
}

// A net, a row's or its running net, by the Measure and toned by its sign.
const netFigure = Effect.fnUntraced(function* (net: number, measure: Measure) {
  return {
    text: yield* netCell(net, measure),
    tone: yield* toneClass(net),
  } satisfies Shown
})

// One figure of a row.
const figure = Effect.fnUntraced(function* (
  column: Exclude<SummaryColumn, "broker" | "runningNet">,
  row: SummaryRow,
  measure: Measure
) {
  switch (column) {
    case "buyLots":
    case "sellLots":
      return { text: yield* lots(row[column]) } satisfies Shown
    case "buyValue":
    case "sellValue":
      return { text: yield* rupiah(row[column]) } satisfies Shown
    case "avgBuy":
    case "avgSell":
      return { text: yield* averageCell(row[column]) } satisfies Shown
    case "net":
      return yield* netFigure(row.net, measure)
    case "freq":
      return { text: yield* plain(row.freq) } satisfies Shown
  }
})

// A row's cells after Broker: its Inventory sparkline, its figures, a dash
// for each where it didn't trade, and its running net through the marked
// day, or a dash where it has none.
function Figures({
  columns,
  row,
  running,
  measure,
  spark,
}: {
  columns: ReadonlyArray<Column>
  row: SummaryRow | undefined
  running: number | undefined
  measure: Measure
  spark: ReactNode
}) {
  return columns.map(({ column, wide }) => {
    if (column === "broker") return null
    if (column === "inventory") return <td key={column}>{spark}</td>
    const shown: Shown | undefined =
      column === "runningNet"
        ? running === undefined
          ? undefined
          : Effect.runSync(netFigure(running, measure))
        : row && Effect.runSync(figure(column, row, measure))
    return (
      <td
        key={column}
        className={cn(
          shown === undefined ? "text-muted-foreground" : shown.tone,
          wide && WIDE_ONLY
        )}
      >
        {shown === undefined ? "–" : shown.text}
      </td>
    )
  })
}

const SPARK_W = 64
const SPARK_H = 20

// What each row's Inventory sparkline draws: every broker's inventory, day
// by day over the range, the day the chart marks and the drag selection.
export interface InventorySparks extends DayFocus {
  readonly values: ReadonlyMap<LineKey, ReadonlyArray<number>>
}

// A one-day selection's shade, in px, so it shows.
const SHADE_MIN = 2

// A broker's broker inventory over the range against a dashed 0, in its
// line's colour or by the sign it ends on, over the drag selection's shade,
// with a dot on the marked day.
function Spark({
  values,
  marked,
  selection,
  color,
}: {
  values: ReadonlyArray<number>
  marked: number | undefined
  selection: DaySpan | undefined
  color: string | undefined
}) {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const y = (value: number) =>
    SPARK_H - 2 - ((value - low) / (high - low || 1)) * (SPARK_H - 4)
  const x = (k: number) => (k / (values.length - 1 || 1)) * SPARK_W
  const path = values
    .map(
      (value, k) =>
        `${k === 0 ? "M" : "L"}${x(k).toFixed(1)},${y(value).toFixed(1)}`
    )
    .join("")
  const ink =
    color === undefined
      ? SIGN_INK[(values.at(-1) ?? 0) > 0 ? "positive" : "negative"]
      : undefined
  const mark = marked === undefined ? undefined : values[marked]
  const shade =
    selection === undefined
      ? undefined
      : { from: x(selection[0]), to: x(selection[1]) }
  return (
    <svg
      aria-hidden
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      className="block"
    >
      {shade !== undefined && (
        <rect
          x={Math.min(shade.from, SPARK_W - SHADE_MIN)}
          width={Math.max(shade.to - shade.from, SHADE_MIN)}
          y={0}
          height={SPARK_H}
          fill="var(--primary)"
          fillOpacity={0.16}
        />
      )}
      <line
        x1={0}
        x2={SPARK_W}
        y1={y(0)}
        y2={y(0)}
        stroke="var(--border-strong)"
        strokeDasharray="2 2"
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        className={ink?.stroke}
        strokeWidth={1.5}
      />
      {marked !== undefined && mark !== undefined && (
        <circle
          cx={x(marked)}
          cy={y(mark)}
          r={2.5}
          fill={color}
          className={ink?.fill}
        />
      )}
    </svg>
  )
}

const SEGMENTS: ReadonlyArray<{ value: Segment; label: string }> = [
  { value: "buyers", label: "Buyers" },
  { value: "sellers", label: "Sellers" },
  { value: "all", label: "All" },
]

const control = cn(
  "hover:bg-elevated grid size-7 place-items-center rounded-sm text-muted-foreground hover:text-foreground",
  kFocus
)

// A pinned row: its line's colour, its tag, and its Hide or Show and Stop
// plotting controls.
function PinnedRow({
  columns,
  line,
  row,
  running,
  measure,
  hidden,
  last,
  plotted,
  onFocus,
  spark,
}: {
  columns: ReadonlyArray<Column>
  line: PinnedLines["lines"][number]
  row: SummaryRow | undefined
  running: number | undefined
  measure: Measure
  hidden: boolean
  // Its Inventory cell.
  spark: ReactNode
  // The last pinned row, ruled off from the rows below.
  last: boolean
  plotted: PinnedLines
  onFocus: (key: LineKey | undefined) => void
}) {
  const name = Effect.runSync(lineName(line))
  return (
    <tr
      onPointerEnter={() => onFocus(line.key)}
      onPointerLeave={() => onFocus(undefined)}
      className={cn(
        "bg-surface hover:bg-elevated",
        last && "[&>*]:border-strong [&>*]:border-b",
        hidden && "opacity-50"
      )}
    >
      <th scope="row" className="font-sans">
        <span className="flex items-center gap-1.5 font-semibold">
          <span
            data-swatch=""
            aria-hidden
            style={{ background: line.color }}
            className="h-4 w-1 shrink-0 rounded-[2px]"
          />
          <BrokerTag broker={line.broker} investorType={line.investorType} />
          <span className="ml-auto flex gap-0.5 pl-1.5">
            <button
              type="button"
              aria-label={`${hidden ? "Show" : "Hide"} ${name} line`}
              onClick={() => plotted.onHide(line.key)}
              className={control}
            >
              {hidden ? (
                <IconEyeOff aria-hidden stroke={1.75} className="size-4" />
              ) : (
                <IconEye aria-hidden stroke={1.75} className="size-4" />
              )}
            </button>
            <button
              type="button"
              aria-label={`Stop plotting ${name}`}
              onClick={() => plotted.onRemove(line)}
              className={control}
            >
              <IconX aria-hidden stroke={1.75} className="size-4" />
            </button>
          </span>
        </span>
      </th>
      <Figures
        columns={columns}
        row={row}
        running={running}
        measure={measure}
        spark={spark}
      />
    </tr>
  )
}

export function BrokerSummary({
  figures,
  measure,
  running,
  plotted,
  onPlot,
  onFocus,
  sort,
  onSort,
  segment,
  onSegment,
  period,
  inventory,
}: {
  // The rows and footer over what it reads, and the range's rows, those
  // that didn't trade there among them.
  figures: {
    readonly rows: ReadonlyArray<SummaryRow>
    readonly range: ReadonlyArray<SummaryRow>
    readonly footer: SummaryFooter
  }
  measure: Measure
  // Each row's running net through the marked day, while one is marked.
  running?: ReadonlyMap<LineKey, number> | undefined
  plotted: PinnedLines
  // A click on an unplotted row.
  onPlot: (line: Line) => void
  // The pointer on a row, or off it: the chart draws its Avg lines.
  onFocus: (key: LineKey | undefined) => void
  // From the URL; none for the default order, which no header marks.
  sort: SummarySort | undefined
  onSort: (sort: SummarySort) => void
  // From the URL: Buyers, Sellers or All.
  segment: Segment
  onSegment: (segment: Segment) => void
  // Beside the heading: the day the rows read, when not the range.
  period?: ReactNode
  inventory: InventorySparks
}) {
  const table = useMemo(
    () =>
      Effect.runSync(
        pinSummary(figures, plotted.lines, sort, segment, running)
      ),
    [figures, plotted.lines, sort, segment, running]
  )
  const columns = useMemo(
    () => Effect.runSync(columnsOf(measure, running !== undefined)),
    [measure, running]
  )
  const spark = (key: LineKey, color?: string) => (
    <Spark
      values={inventory.values.get(key) ?? []}
      marked={inventory.marked}
      selection={inventory.selection}
      color={color}
    />
  )
  return (
    <section
      aria-labelledby="broker-summary"
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="broker-summary" className="text-[14px] font-semibold">
          Broker summary
        </h3>
        {period}
        <span className="text-[12px] text-muted-foreground">
          Plotted brokers stay pinned on top · point at a row for its Avg lines
          · click an unplotted row to plot it
        </span>
      </div>
      <Picks
        label="Segment"
        options={SEGMENTS.map(({ value, label }) => ({
          value,
          label: `${label} ${table.counts[value]}`,
        }))}
        value={segment}
        onPick={onSegment}
        className="h-[30px]"
      />
      {/* Docked beside the plot, it scrolls within the plot's height; under
          it, below 1100px, past 70% of the screen's. Its figures are 12 px
          until 2600px, so its columns fit the dock, and 14 px in the wider
          dock past it; its rows are 30 px targets. */}
      <div className="max-h-[70dvh] min-h-0 flex-1 overflow-auto @min-[68.75rem]/inventory:max-h-none">
        <table
          aria-label="Broker summary"
          className="w-full text-[12px] whitespace-nowrap @min-[162.5rem]/inventory:text-[14px] [&_td]:h-[30px] [&_td]:px-1.5 [&_td]:py-1 [&_td]:text-right @min-[162.5rem]/inventory:[&_td]:px-2 [&_td:last-child]:pr-0 [&_th]:h-[30px] [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-right [&_th]:font-medium [&_th]:text-muted-foreground @min-[162.5rem]/inventory:[&_th]:px-2 [&_th:first-child]:pl-0 [&_th:first-child]:text-left [&_th:last-child]:pr-0 [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-card [&_thead_th:nth-child(2)]:text-left [&_tr]:border-b [&_tr]:border-border"
        >
          <thead>
            <tr>
              {columns.map(({ column, wide }) =>
                column === "inventory" ? (
                  <th key={column} scope="col">
                    {LABELS[column]}
                  </th>
                ) : (
                  <SortHeader
                    key={column}
                    column={column}
                    wide={wide}
                    label={
                      column === "net"
                        ? Effect.runSync(netHeader(measure))
                        : LABELS[column]
                    }
                    sort={sort}
                    onSort={onSort}
                  />
                )
              )}
            </tr>
          </thead>
          <tbody className="num">
            {table.pinned.map(({ line, row }, at) => (
              <PinnedRow
                key={line.key}
                columns={columns}
                line={line}
                row={row}
                running={running?.get(line.key)}
                measure={measure}
                hidden={plotted.hidden.has(line.key)}
                last={at === table.pinned.length - 1}
                plotted={plotted}
                onFocus={onFocus}
                spark={spark(line.key, line.color)}
              />
            ))}
            {table.rest.map(({ line, row }) => (
              <tr
                key={line.key}
                onClick={() => onPlot(line)}
                onPointerEnter={() => onFocus(line.key)}
                onPointerLeave={() => onFocus(undefined)}
                className="hover:bg-elevated cursor-pointer"
              >
                <th scope="row" className="font-sans">
                  <button
                    type="button"
                    title={`Plot ${Effect.runSync(lineName(line))}`}
                    className={cn("inline-flex items-center gap-1.5", kFocus)}
                  >
                    <span
                      data-swatch=""
                      aria-hidden
                      className="h-4 w-1 shrink-0 rounded-[2px]"
                    />
                    <BrokerTag
                      broker={line.broker}
                      investorType={line.investorType}
                    />
                  </button>
                </th>
                <Figures
                  columns={columns}
                  row={row}
                  running={running?.get(line.key)}
                  measure={measure}
                  spark={spark(line.key)}
                />
              </tr>
            ))}
            {table.rest.length === 0 && segment !== "all" && (
              <tr>
                <td colSpan={columns.length}>
                  <span className="block text-left text-muted-foreground">
                    No other net {segment}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted-foreground">
        {Effect.runSync(footerLine(figures.footer))}
      </p>
    </section>
  )
}
