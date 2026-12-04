// The Broker inventory rail's two rows (spec apinrdw/kumora#925, variant A):
// the hovered or pinned day's figures, and the drag selection's, which shows
// an empty state until a drag. Each date opens that recorded day in Market
// Live Waves.
import type {
  BrokerCode,
  InvestorType,
  StockCode,
  WibDate,
} from "@workspace/relay"
import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { KButton } from "@/components/k/button"
import { Delta } from "@/components/k/delta"
import { kCard, kFocus } from "@/components/k/styles"
import { BrokerTag } from "@/components/stocks/broker-tag"
import { averageCell, netCell } from "@/components/stocks/broker-summary"
import type {
  HoverDay,
  Measure,
  SelectionSummary,
} from "@/lib/broker-inventory"
import { count, dayLabel, plain, price, toneClass } from "@/lib/format"

const tableClass =
  "w-full text-[12.5px] whitespace-nowrap [&_td]:py-1 [&_td]:pl-1 [&_td]:text-right [&_th]:py-1 [&_th]:pl-1 [&_th]:text-right [&_th]:font-medium [&_th]:text-muted-foreground [&_th:first-child]:pl-0 [&_th:first-child]:text-left [&_thead_th]:text-[11.5px] [&_tbody_tr]:border-t [&_tbody_tr]:border-border"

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
        "decoration-strong font-semibold underline underline-offset-[3px]",
        kFocus
      )}
    >
      {label}
    </Link>
  )
}

// Each plotted broker's line colour and investor type.
interface BrokerMarks {
  readonly colors: ReadonlyMap<BrokerCode, string>
  readonly types: ReadonlyMap<BrokerCode, InvestorType>
}

function BrokerCell({
  broker,
  marks,
}: {
  broker: BrokerCode
  marks: BrokerMarks
}) {
  return (
    <th scope="row" className="font-sans">
      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
        <span
          aria-hidden
          style={{ background: marks.colors.get(broker) }}
          className="size-2 rounded-full"
        />
        <BrokerTag broker={broker} investorType={marks.types.get(broker)} />
      </span>
    </th>
  )
}

// A broker's row: its net, any cells `children` adds after it, its
// averages and its Freq.
function FigureRow({
  row,
  measure,
  marks,
  children,
}: {
  row: {
    readonly broker: BrokerCode
    readonly net: number
    readonly avgBuy: number | undefined
    readonly avgSell: number | undefined
    readonly freq: number
  }
  measure: Measure
  marks: BrokerMarks
  children?: ReactNode
}) {
  return (
    <tr>
      <BrokerCell broker={row.broker} marks={marks} />
      <td className={Effect.runSync(toneClass(row.net))}>
        {Effect.runSync(netCell(row.net, measure))}
      </td>
      {children}
      <td>{Effect.runSync(averageCell(row.avgBuy))}</td>
      <td>{Effect.runSync(averageCell(row.avgSell))}</td>
      <td>{Effect.runSync(plain(row.freq))}</td>
    </tr>
  )
}

function Head({ columns }: { columns: ReadonlyArray<string> }) {
  return (
    <thead>
      <tr>
        {columns.map((column) => (
          <th key={column} scope="col">
            {column}
          </th>
        ))}
      </tr>
    </thead>
  )
}

function Panel({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-label={label}
      className={cn(kCard, "flex min-w-0 flex-col gap-2", className)}
    >
      {children}
    </section>
  )
}

// A table too wide for its row scrolls inside it.
function Scroll({ children }: { children: ReactNode }) {
  return <div className="min-w-0 overflow-x-auto">{children}</div>
}

export function HoverDayPanel({
  code,
  hover,
  pinned,
  measure,
  marks,
}: {
  code: StockCode
  hover: HoverDay
  pinned: boolean
  measure: Measure
  marks: BrokerMarks
}) {
  return (
    <Panel label="Day">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
        <DayLink code={code} day={hover.day} />
        <span className="text-muted-foreground">
          Close{" "}
          <span className="num font-semibold text-foreground">
            {hover.close === undefined
              ? "–"
              : Effect.runSync(price(hover.close))}
          </span>
        </span>
      </div>
      <Scroll>
        <table aria-label="Day figures" className={tableClass}>
          <Head
            columns={["Broker", "Net", "Day", "Avg buy", "Avg sell", "Freq"]}
          />
          <tbody className="num">
            {hover.rows.map((row) => (
              <FigureRow
                key={row.broker}
                row={row}
                measure={measure}
                marks={marks}
              >
                <td className={Effect.runSync(toneClass(row.dayNet))}>
                  {Effect.runSync(netCell(row.dayNet, measure))}
                </td>
              </FigureRow>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="text-[11px] text-muted-foreground">
        {pinned
          ? "Pinned · Esc or a click on the chart unpins"
          : "Click the chart to pin a day · drag to select days"}
      </p>
    </Panel>
  )
}

// The drag selection's row: its figures, or before a drag, what a drag does.
export function SelectionPanel({
  code,
  selection,
  measure,
  marks,
  onClear,
}: {
  code: StockCode
  selection: SelectionSummary | undefined
  measure: Measure
  marks: BrokerMarks
  onClear: () => void
}) {
  if (selection === undefined)
    return (
      <Panel
        label="Selection"
        className="border-strong border-dashed bg-transparent"
      >
        <h3 className="text-secondary-text text-[13px] font-semibold">
          Selection
        </h3>
        <p className="text-[13px] text-muted-foreground">
          Drag across the chart to total the plotted brokers over those days.
        </p>
      </Panel>
    )
  const { total } = selection
  return (
    <Panel label="Selection" className="border-ring/40">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 text-[13px]">
          <h3 className="sr-only">Selection</h3>
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <DayLink code={code} day={selection.from} />
            {selection.to !== selection.from && (
              <>
                <span aria-hidden>–</span>
                <DayLink code={code} day={selection.to} />
              </>
            )}
          </p>
          <p className="text-[12px] text-muted-foreground">
            <span className="num">
              {Effect.runSync(count(selection.days, "day", "days"))}
            </span>{" "}
            · price <Delta value={selection.change} empty="–" />
          </p>
        </div>
        <KButton variant="ghost" size="sm" onClick={onClear}>
          Clear
        </KButton>
      </div>
      <Scroll>
        <table aria-label="Selection figures" className={tableClass}>
          <Head columns={["Broker", "Net", "Avg buy", "Avg sell", "Freq"]} />
          <tbody className="num">
            {selection.rows.map((row) => (
              <FigureRow
                key={row.broker}
                row={row}
                measure={measure}
                marks={marks}
              />
            ))}
          </tbody>
          <tfoot className="num border-strong border-t font-semibold">
            <tr>
              <th scope="row" className="font-sans">
                Total
              </th>
              <td className={Effect.runSync(toneClass(total.net))}>
                {Effect.runSync(netCell(total.net, measure))}
              </td>
              <td>{Effect.runSync(averageCell(total.avgBuy))}</td>
              <td>{Effect.runSync(averageCell(total.avgSell))}</td>
              <td aria-label="No Freq: it counts one broker's trades" />
            </tr>
          </tfoot>
        </table>
      </Scroll>
    </Panel>
  )
}
