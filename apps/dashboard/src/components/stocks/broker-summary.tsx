// The Broker inventory tab's Broker summary (spec apinrdw/kumora#437,
// "Broker summary"; sortable as in spec apinrdw/kumora#925): every broker
// code and investor type that traded the code in the range, or on the day
// the chart marks (apinrdw/kumora#949), by net unless a header sorts it.
// It is the chart's legend too (spec apinrdw/kumora#1065, "Broker summary
// as legend"): each plotted line is pinned on top in plotted order, in its
// colour, with a control to hide or show its line and one to stop plotting
// it. A click on any other row plots it. Its columns are compact until
// the dock is 600px wide (spec apinrdw/kumora#1065, "Columns").
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { IconEye, IconEyeOff, IconX } from "@tabler/icons-react"
import { type ReactNode, useMemo } from "react"

import { SortButton } from "@/components/k/data-table"
import { kFocus } from "@/components/k/styles"
import { BrokerTag } from "@/components/stocks/broker-tag"
import {
  type Line,
  type LineKey,
  lineName,
  type Measure,
  nextSummarySort,
  pinSummary,
  summaryColumns,
  type SummaryColumn,
  type SummaryFooter,
  type SummaryRow,
  type SummarySort,
} from "@/lib/broker-inventory"
import {
  compact,
  compactIdr,
  count,
  lots,
  plain,
  rupiah,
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
export const netHeader = (measure: Measure) =>
  Effect.succeed(measure === "lots" ? "Net lots" : "Net value")

export const averageCell = (average: number | undefined) =>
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
const LABELS: Readonly<Record<SummaryColumn, string>> = {
  broker: "Broker",
  buyLots: "Buy lots",
  buyValue: "Buy value",
  avgBuy: "Avg buy",
  sellLots: "Sell lots",
  sellValue: "Sell value",
  avgSell: "Avg sell",
  net: "Net",
  runningNet: "Running net",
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

type Column = { readonly column: SummaryColumn; readonly wide: boolean }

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
  sort: SummarySort
  onSort: (sort: SummarySort) => void
}) {
  const dir = sort.column === column ? sort.dir : undefined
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

// One figure of a row, or a dash where it didn't trade.
const figure = (
  column: Exclude<SummaryColumn, "broker" | "runningNet">,
  row: SummaryRow,
  measure: Measure
): { text: string; tone?: string } => {
  switch (column) {
    case "buyLots":
    case "sellLots":
      return { text: Effect.runSync(lots(row[column])) }
    case "buyValue":
    case "sellValue":
      return { text: Effect.runSync(rupiah(row[column])) }
    case "avgBuy":
    case "avgSell":
      return { text: Effect.runSync(averageCell(row[column])) }
    case "net":
      return {
        text: Effect.runSync(netCell(row.net, measure)),
        tone: Effect.runSync(toneClass(row.net)),
      }
    case "freq":
      return { text: Effect.runSync(plain(row.freq)) }
  }
}

// A row's figures, a dash for each where it didn't trade, and its running
// net through the marked day, or a dash where it has none.
function Figures({
  columns,
  row,
  running,
  measure,
}: {
  columns: ReadonlyArray<Column>
  row: SummaryRow | undefined
  running: number | undefined
  measure: Measure
}) {
  return columns.map(({ column, wide }) => {
    if (column === "broker") return null
    const shown =
      column === "runningNet"
        ? running === undefined
          ? undefined
          : {
              text: Effect.runSync(netCell(running, measure)),
              tone: Effect.runSync(toneClass(running)),
            }
        : row && figure(column, row, measure)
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
}: {
  columns: ReadonlyArray<Column>
  line: PinnedLines["lines"][number]
  row: SummaryRow | undefined
  running: number | undefined
  measure: Measure
  hidden: boolean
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
      />
    </tr>
  )
}

export function BrokerSummary({
  rows,
  footer,
  measure,
  running,
  plotted,
  onPlot,
  onFocus,
  sort,
  onSort,
  period,
  action,
}: {
  rows: ReadonlyArray<SummaryRow>
  footer: SummaryFooter
  measure: Measure
  // Each row's running net through the marked day, while one is marked.
  running?: ReadonlyMap<LineKey, number> | undefined
  plotted: PinnedLines
  // A click on an unplotted row.
  onPlot: (row: SummaryRow) => void
  // The pointer on a row, or off it: the chart draws its Avg lines.
  onFocus: (key: LineKey | undefined) => void
  // From the URL.
  sort: SummarySort
  onSort: (sort: SummarySort) => void
  // Beside the heading: the day the rows read, when not the range.
  period?: ReactNode
  // At the heading row's end: the dock's collapse button.
  action?: ReactNode
}) {
  const table = useMemo(
    () => Effect.runSync(pinSummary(rows, plotted.lines, sort, running)),
    [rows, plotted.lines, sort, running]
  )
  const columns = useMemo(
    () => Effect.runSync(columnsOf(measure, running !== undefined)),
    [measure, running]
  )
  return (
    <section
      aria-labelledby="broker-summary"
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h3 id="broker-summary" className="text-[14px] font-semibold">
            Broker summary
          </h3>
          {period}
          <span className="text-[12px] text-muted-foreground">
            Plotted brokers stay pinned on top · point at a row for its Avg
            lines · click an unplotted row to plot it
          </span>
        </div>
        {action}
      </div>
      {/* Docked beside the plot, it scrolls within the plot's height. Its
          figures are 12 px until 2600px, so its columns fit the dock, and
          14 px in the wider dock past it; its rows are 30 px targets. */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table
          aria-label="Broker summary"
          className="w-full text-[12px] whitespace-nowrap @min-[162.5rem]/inventory:text-[14px] [&_td]:h-[30px] [&_td]:px-1.5 [&_td]:py-1 [&_td]:text-right @min-[162.5rem]/inventory:[&_td]:px-2 [&_td:last-child]:pr-0 [&_th]:h-[30px] [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-right [&_th]:font-medium [&_th]:text-muted-foreground @min-[162.5rem]/inventory:[&_th]:px-2 [&_th:first-child]:pl-0 [&_th:first-child]:text-left [&_th:last-child]:pr-0 [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-card [&_tr]:border-b [&_tr]:border-border"
        >
          <thead>
            <tr>
              {columns.map(({ column, wide }) => (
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
              ))}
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
              />
            ))}
            {table.rest.map((row) => (
              <tr
                key={row.key}
                onClick={() => onPlot(row)}
                onPointerEnter={() => onFocus(row.key)}
                onPointerLeave={() => onFocus(undefined)}
                className="hover:bg-elevated cursor-pointer"
              >
                <th scope="row" className="font-sans">
                  <button
                    type="button"
                    title={`Plot ${Effect.runSync(lineName(row))}`}
                    className={cn("inline-flex items-center gap-1.5", kFocus)}
                  >
                    <span
                      data-swatch=""
                      aria-hidden
                      className="h-4 w-1 shrink-0 rounded-[2px]"
                    />
                    <BrokerTag
                      broker={row.broker}
                      investorType={row.investorType}
                    />
                  </button>
                </th>
                <Figures
                  columns={columns}
                  row={row}
                  running={running?.get(row.key)}
                  measure={measure}
                />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted-foreground">
        {Effect.runSync(footerLine(footer))}
      </p>
    </section>
  )
}
