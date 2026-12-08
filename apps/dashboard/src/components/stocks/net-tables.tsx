// The Broker inventory tab's Net buyers and Net sellers tables (spec
// apinrdw/kumora#925, variant A), under the chart: each broker code and
// investor type on its side of 0 over the Range, with a spark of its broker inventory, its net, a bar
// of that net against the largest one, its average price on that side and
// its Freq. A row's click adds or removes its line, as the Broker
// summary's does.
//
// Their columns follow their own width: below 1100px the cells tighten, the
// spark shrinks and the bar goes, so Freq is never cut off; below 720px the
// two stack.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useMemo } from "react"

import { kCard, kFocus } from "@/components/k/styles"
import { BrokerTag } from "@/components/stocks/broker-tag"
import {
  averageCell,
  netCell,
  netHeader,
} from "@/components/stocks/broker-summary"
import {
  brokerCount,
  type BrokerPair,
  brokersToDate,
  type Lens,
  type LineKey,
  type Measure,
  netSides,
  type SummaryRow,
} from "@/lib/broker-inventory"
import { count, SIGN_INK, plain, toneClass } from "@/lib/format"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"

type Side = "buyers" | "sellers"

const SIDE = {
  buyers: {
    label: "Net buyers",
    average: "Avg buy",
    averageOf: "avgBuy",
    sign: "positive",
  },
  sellers: {
    label: "Net sellers",
    average: "Avg sell",
    averageOf: "avgSell",
    sign: "negative",
  },
} as const satisfies Record<
  Side,
  {
    label: string
    average: string
    averageOf: keyof SummaryRow
    sign: keyof typeof SIGN_INK
  }
>

const tableClass =
  "w-full text-[13px] whitespace-nowrap [&_td]:px-2 [&_td]:py-1 [&_td]:text-right [&_th]:px-2 [&_th]:py-1 [&_th]:text-right [&_th]:font-medium [&_th]:text-muted-foreground [&_th:first-child]:pl-0 [&_th:first-child]:text-left [&_td:first-child]:pl-0 [&_td:first-child]:text-left [&_td:nth-child(2)]:text-left [&_th:nth-child(2)]:text-left [&_td:last-child]:pr-0 [&_th:last-child]:pr-0 [&_thead_th]:text-[12px] [&_tbody_tr]:border-t [&_tbody_tr]:border-border @max-[68.75rem]/net-tables:text-[12px] @max-[68.75rem]/net-tables:[&_td]:px-1 @max-[68.75rem]/net-tables:[&_th]:px-1 @max-[68.75rem]/net-tables:[&_thead_th]:text-[11px]"

// Below 1100px of the tables' width.
const wideOnly = "@max-[68.75rem]/net-tables:hidden"

const SPARK_W = 96
const SPARK_H = 24

// A broker's running net over the Range, against a dashed 0.
function Spark({
  values,
  sign,
}: {
  values: ReadonlyArray<number>
  sign: keyof typeof SIGN_INK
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
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      preserveAspectRatio="none"
      className="block h-6 w-24 @max-[68.75rem]/net-tables:w-13"
    >
      <line
        x1={0}
        x2={SPARK_W}
        y1={y(0)}
        y2={y(0)}
        stroke="var(--border-strong)"
        strokeDasharray="2 2"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={path}
        fill="none"
        className={SIGN_INK[sign].stroke}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

// A net as a bar from the middle, its length against the largest net of
// either side.
function NetBar({ net, largest }: { net: number; largest: number }) {
  const width = largest === 0 ? 0 : (Math.abs(net) / largest) * 50
  return (
    <div className="before:bg-strong relative h-1.5 w-full min-w-[60px] before:absolute before:-inset-y-[3px] before:left-1/2 before:w-px">
      <span
        className={cn(
          "absolute top-0 h-1.5 rounded-[2px]",
          net >= 0
            ? [SIGN_INK.positive.bg, "left-1/2"]
            : [SIGN_INK.negative.bg, "right-1/2"]
        )}
        style={{ width: `${width}%` }}
      />
    </div>
  )
}

// One broker's row: a click anywhere on it toggles its chip.
function NetRow({
  row,
  side,
  net,
  largest,
  measure,
  color,
  plotted,
  onToggle,
}: {
  row: SummaryRow
  side: Side
  // Its broker inventory, day by day over the Range.
  net: ReadonlyArray<number>
  largest: number
  measure: Measure
  // Its line colour, when the chart plots it.
  color: string | undefined
  // Whether a single-broker chip plots it.
  plotted: boolean
  onToggle: (row: SummaryRow) => void
}) {
  const { sign, averageOf } = SIDE[side]
  return (
    <tr
      onClick={() => onToggle(row)}
      className="hover:bg-elevated cursor-pointer"
    >
      <th scope="row" className="font-sans">
        <button
          type="button"
          aria-pressed={plotted}
          className={cn(
            "inline-flex items-center gap-1.5 font-semibold text-foreground",
            kFocus
          )}
        >
          <span
            aria-hidden
            style={{ background: color }}
            className={cn(
              "size-2 rounded-full",
              color === undefined && "hidden"
            )}
          />
          <BrokerTag broker={row.broker} investorType={row.investorType} />
        </button>
      </th>
      <td>
        <Spark values={net} sign={sign} />
      </td>
      <td className={Effect.runSync(toneClass(row.net))}>
        {Effect.runSync(netCell(row.net, measure))}
      </td>
      <td className={wideOnly}>
        <NetBar net={row.net} largest={largest} />
      </td>
      <td>{Effect.runSync(averageCell(row[averageOf]))}</td>
      <td>{Effect.runSync(plain(row.freq))}</td>
    </tr>
  )
}

function SideTable({
  side,
  rows,
  toDate,
  largest,
  measure,
  colors,
  pressed,
  onToggle,
}: {
  side: Side
  rows: ReadonlyArray<SummaryRow>
  toDate: ReadonlyMap<LineKey, { readonly net: ReadonlyArray<number> }>
  largest: number
  measure: Measure
  colors: ReadonlyMap<LineKey, string>
  pressed: ReadonlySet<BrokerPair>
  onToggle: (row: SummaryRow) => void
}) {
  const { label, average } = SIDE[side]
  const id = `net-${side}`
  return (
    <section
      aria-labelledby={id}
      className={cn(kCard, "flex min-w-0 flex-col gap-1.5")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={id} className="text-[13px] font-semibold">
          {label}
        </h3>
        <span className={cn("text-[11px] text-muted-foreground", wideOnly)}>
          {Effect.runSync(
            Effect.flatMap(brokerCount(rows), (brokers) =>
              count(brokers, "broker", "brokers")
            )
          )}{" "}
          · click to plot
        </span>
      </div>
      <div className="min-w-0 overflow-x-auto">
        <table aria-label={label} className={tableClass}>
          <thead>
            <tr>
              <th scope="col">Broker</th>
              <th scope="col">Inventory</th>
              <th scope="col">{Effect.runSync(netHeader(measure))}</th>
              <th scope="col" className={cn("min-w-[90px]", wideOnly)}>
                <span className="sr-only">Net bar</span>
              </th>
              <th scope="col">{average}</th>
              <th scope="col">Freq</th>
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((row) => (
              <NetRow
                key={row.key}
                row={row}
                side={side}
                net={toDate.get(row.key)?.net ?? []}
                largest={largest}
                measure={measure}
                color={colors.get(row.key)}
                plotted={pressed.has(row.key)}
                onToggle={onToggle}
              />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-muted-foreground">
                  No {label.toLowerCase()} over this range
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// The two tables over the Range under the lens, from the Broker summary's
// rows.
const netTablesView = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  summary: ReadonlyArray<SummaryRow>
) {
  let largest = 0
  for (const { net } of summary) largest = Math.max(largest, Math.abs(net))
  return {
    ...(yield* netSides(summary)),
    toDate: yield* brokersToDate(read, lens, summary),
    largest,
  }
})

export function NetTables({
  read,
  lens,
  summary,
  colors,
  pressed,
  onToggle,
}: {
  read: BrokerInventoryRead
  lens: Lens
  summary: ReadonlyArray<SummaryRow>
  // Each plotted line's colour.
  colors: ReadonlyMap<LineKey, string>
  // The rows a single-broker chip plots.
  pressed: ReadonlySet<BrokerPair>
  onToggle: (row: SummaryRow) => void
}) {
  const view = useMemo(
    () => Effect.runSync(netTablesView(read, lens, summary)),
    [read, lens, summary]
  )
  const shared = {
    toDate: view.toDate,
    largest: view.largest,
    measure: lens.measure,
    colors,
    pressed,
    onToggle,
  }
  return (
    <div className="@container/net-tables order-3 min-w-0">
      <div className="grid grid-cols-1 items-start gap-3.5 @min-[45rem]/net-tables:grid-cols-2">
        <SideTable side="buyers" rows={view.buyers} {...shared} />
        <SideTable side="sellers" rows={view.sellers} {...shared} />
      </div>
    </div>
  )
}
