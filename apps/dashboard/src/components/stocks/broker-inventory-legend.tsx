// The Broker inventory chart's legend (spec apinrdw/kumora#938, "Legend"):
// at the plot's top left, a row per plotted line with its Net, Avg buy, Avg
// sell and Freq. While a day is hovered or pinned it reads that day: its
// open, high, low and close, the running net, the day's net, the averages through that day and that day's
// Freq. Otherwise it reads the drag selection, or the whole Range with none.
// It lies over the canvas and lets the pointer through its rows, but for
// where it is too narrow for its table, which then scrolls. Its
// heading takes the pointer: the chart's hover ends there, so the heading
// reads the selection again and its Clear stays put under the pointer.
// Each date opens that recorded day in Market Live Waves.
import type { StockCode, WibDate } from "@workspace/relay"
import { IconChevronDown } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useState, type ReactNode } from "react"

import { Delta } from "@/components/k/delta"
import { kFocus } from "@/components/k/styles"
import type { InventoryLine } from "@/components/stocks/broker-inventory-chart"
import { averageCell, netCell } from "@/components/stocks/broker-summary"
import { BrokerTag } from "@/components/stocks/broker-tag"
import {
  candleFigures,
  type LegendFigures,
  type LineKey,
  type Measure,
} from "@/lib/broker-inventory"
import { count, dayLabel, plain, toneClass } from "@/lib/format"

type LegendRow = LegendFigures["rows"][number]

const interactive = cn("pointer-events-auto", kFocus)

// A day, as a link to its recorded day in Market Live Waves.
function DayLink({ code, day }: { code: StockCode; day: WibDate }) {
  const label = Effect.runSync(dayLabel(day))
  return (
    <Link
      to="/market-live"
      search={{ code, day }}
      aria-label={`Open ${label} in Market Live Waves`}
      title="Open in Market Live Waves"
      className={cn(
        "decoration-strong font-semibold text-foreground underline underline-offset-[3px]",
        interactive
      )}
    >
      {label}
    </Link>
  )
}

// What the legend reads: its label, its days, and what else they carry.
function Heading({
  code,
  legend,
  pinned,
  onClear,
}: {
  code: StockCode
  legend: LegendFigures
  pinned: boolean
  onClear: () => void
}) {
  if (legend.kind === "day")
    return (
      <>
        <span className="text-muted-foreground">
          {pinned ? "Pinned" : "Day"}
        </span>
        <DayLink code={code} day={legend.day} />
        {legend.candle === undefined ? (
          <span className="text-muted-foreground">No candle</span>
        ) : (
          <span className="num text-muted-foreground">
            {Effect.runSync(candleFigures(legend.candle)).map(
              ({ letter, text }, at) => (
                <span key={letter} className={at > 0 ? "ml-1" : undefined}>
                  {at > 0 && " "}
                  {letter}{" "}
                  <span className="font-semibold text-foreground">{text}</span>
                </span>
              )
            )}
          </span>
        )}
        {pinned && <span className="text-muted-foreground">Esc unpins</span>}
      </>
    )
  const selection = legend.kind === "selection"
  return (
    <>
      <span className={selection ? "text-primary" : "text-muted-foreground"}>
        {selection ? "Selection" : "Range"}
      </span>
      <span className="inline-flex flex-wrap items-baseline gap-x-1">
        <DayLink code={code} day={legend.from} />
        {legend.to !== legend.from && (
          <>
            <span aria-hidden>–</span>
            <DayLink code={code} day={legend.to} />
          </>
        )}
      </span>
      <span className="num text-muted-foreground">
        {Effect.runSync(count(legend.days, "day", "days"))}
      </span>
      <span className="text-muted-foreground">
        price <Delta value={legend.change} empty="–" />
      </span>
      {selection && (
        <button
          type="button"
          onClick={onClear}
          className={cn(
            "hover:bg-selected rounded-xs px-1 font-medium text-primary",
            interactive
          )}
        >
          Clear
        </button>
      )}
    </>
  )
}

function Cell({ net, measure }: { net: number; measure: Measure }) {
  return (
    <td className={Effect.runSync(toneClass(net))}>
      {Effect.runSync(netCell(net, measure))}
    </td>
  )
}

const tableClass =
  "num text-[11.5px] leading-[18px] whitespace-nowrap [&_td]:pl-3 [&_td]:text-right [&_th]:text-left [&_th]:font-medium [&_thead_th]:pl-3 [&_thead_th]:text-right [&_thead_th]:text-[10.5px] [&_thead_th]:text-muted-foreground [&_thead_th:first-child]:pl-0 [&_thead_th:first-child]:text-left"

// The table's box. Where the room right of the net axis is narrower than
// 28rem, as on a phone, the table can outgrow it: the box then takes the
// pointer, scrolls sideways and, past 14rem tall, down, with the header row
// and the lines' column held in place, so every figure stays in reach and
// most of the plot stays in view. Wider, its rows let the pointer through
// to the plot.
const scrollerClass =
  "min-w-0 overflow-x-auto overscroll-contain @max-[28rem]/legend:pointer-events-auto @max-[28rem]/legend:max-h-56 @max-[28rem]/legend:overflow-y-auto @max-[28rem]/legend:[&_thead_th]:sticky @max-[28rem]/legend:[&_thead_th]:top-0 @max-[28rem]/legend:[&_thead_th]:z-10 @max-[28rem]/legend:[&_th:first-child]:sticky @max-[28rem]/legend:[&_th:first-child]:left-0 @max-[28rem]/legend:[&_th]:bg-canvas @max-[28rem]/legend:[&_thead_th:first-child]:z-20 @max-[28rem]/legend:[&_tbody_th]:pr-1"

export function BrokerInventoryLegend({
  code,
  legend,
  lines,
  measure,
  pinned,
  onClear,
  onFocus,
}: {
  code: StockCode
  legend: LegendFigures
  // The plotted lines, for each row's colour.
  lines: ReadonlyArray<InventoryLine>
  measure: Measure
  pinned: boolean
  // Clears the drag selection.
  onClear: () => void
  // The pointer on a row's line, or off it: the chart draws its Avg lines.
  onFocus: (key: LineKey | undefined) => void
}) {
  // Folded, it keeps only its heading, so a narrow plot shows its lines.
  const [open, setOpen] = useState(true)
  const color = new Map(lines.map((line) => [line.key, line.color]))
  const columns = [
    "Line",
    "Net",
    ...(legend.kind === "day" ? ["Day"] : []),
    "Avg buy",
    "Avg sell",
    "Freq",
  ]
  const rows: ReactNode = (legend.rows as ReadonlyArray<LegendRow>).map(
    (row) => (
      <tr key={row.key}>
        <th scope="row" className="font-sans">
          {/* Only the line's tag takes the pointer: the rest of the row lets
              it through to the plot. */}
          <span
            className="pointer-events-auto inline-flex items-center gap-1.5 font-semibold text-foreground"
            onPointerEnter={() => onFocus(row.key)}
            onPointerLeave={() => onFocus(undefined)}
          >
            <span
              aria-hidden
              style={{ background: color.get(row.key) }}
              className="h-0.5 w-2.5 rounded-full"
            />
            <BrokerTag broker={row.broker} investorType={row.investorType} />
          </span>
        </th>
        <Cell net={row.net} measure={measure} />
        {"dayNet" in row && <Cell net={row.dayNet} measure={measure} />}
        <td>{Effect.runSync(averageCell(row.avgBuy))}</td>
        <td>{Effect.runSync(averageCell(row.avgSell))}</td>
        <td>{Effect.runSync(plain(row.freq))}</td>
      </tr>
    )
  )
  return (
    <section
      aria-label="Chart legend"
      className={cn(
        "bg-canvas/80 pointer-events-none flex w-fit max-w-full flex-col gap-1 rounded-sm border px-2 py-1.5 text-[12px] backdrop-blur-[2px]",
        legend.kind === "selection" || pinned
          ? "border-primary/40"
          : "border-border"
      )}
    >
      <div className="pointer-events-auto flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            open ? "Hide the legend's figures" : "Show the legend's figures"
          }
          onClick={() => setOpen(!open)}
          className={cn(
            "grid size-4 place-items-center self-center rounded-xs text-muted-foreground hover:text-foreground",
            interactive
          )}
        >
          <IconChevronDown
            aria-hidden
            stroke={1.75}
            className={cn(
              "size-3.5 transition-transform",
              !open && "-rotate-90"
            )}
          />
        </button>
        <Heading
          code={code}
          legend={legend}
          pinned={pinned}
          onClear={onClear}
        />
      </div>
      {open && legend.rows.length > 0 && (
        <div className={scrollerClass}>
          <table aria-label="Legend figures" className={tableClass}>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column === "Line" ? (
                      <span className="sr-only">Line</span>
                    ) : (
                      column
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
