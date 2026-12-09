// The Broker inventory tab's Broker summary (spec apinrdw/kumora#437,
// "Broker summary"; sortable as in spec apinrdw/kumora#925): every broker
// code and investor type that traded the code in the range, or on the day
// the chart marks (apinrdw/kumora#949), by net unless a header sorts it,
// with a swatch on each plotted one. A row's click adds or removes its line
// (`toggleRow`).
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useMemo } from "react"

import { SortButton } from "@/components/k/data-table"
import { kFocus } from "@/components/k/styles"
import { BrokerTag } from "@/components/stocks/broker-tag"
import {
  type BrokerPair,
  type LineKey,
  type Measure,
  nextSummarySort,
  type SummaryColumn,
  type SummaryFooter,
  type SummaryRow,
  type SummarySort,
  sortSummary,
} from "@/lib/broker-inventory"
import {
  compact,
  compactIdr,
  count,
  lots,
  plain,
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

// The headers, in column order; Net's label follows the Measure.
const COLUMNS: ReadonlyArray<{ column: SummaryColumn; label: string }> = [
  { column: "broker", label: "Broker" },
  { column: "buyLots", label: "Buy lots" },
  { column: "avgBuy", label: "Avg buy" },
  { column: "sellLots", label: "Sell lots" },
  { column: "avgSell", label: "Avg sell" },
  { column: "net", label: "Net" },
  { column: "freq", label: "Freq" },
]

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const

// A header that sorts its column, and flips the sort when it already does.
function SortHeader({
  column,
  label,
  sort,
  onSort,
}: {
  column: SummaryColumn
  label: string
  sort: SummarySort
  onSort: (sort: SummarySort) => void
}) {
  const dir = sort.column === column ? sort.dir : undefined
  return (
    <th
      scope="col"
      aria-sort={dir === undefined ? "none" : ARIA_SORT[dir]}
      className={cn(dir !== undefined && "text-foreground")}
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

export function BrokerSummary({
  rows,
  footer,
  measure,
  colors,
  pressed,
  onToggle,
  onFocus,
  sort,
  onSort,
  period,
  action,
}: {
  rows: ReadonlyArray<SummaryRow>
  footer: SummaryFooter
  measure: Measure
  // Each plotted line's colour.
  colors: ReadonlyMap<LineKey, string>
  // The rows a single-broker chip plots.
  pressed: ReadonlySet<BrokerPair>
  onToggle: (row: SummaryRow) => void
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
  const sorted = useMemo(
    () => Effect.runSync(sortSummary(rows, sort)),
    [rows, sort]
  )
  return (
    <section
      aria-labelledby="broker-summary"
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h3 id="broker-summary" className="text-[13px] font-semibold">
            Broker summary
          </h3>
          {period}
          <span className="text-[12px] text-muted-foreground">
            Sort by any column · click a row to add or remove its line
          </span>
        </div>
        {action}
      </div>
      {/* Docked beside the plot, it scrolls within the plot's height. Its
          figures are a size down until 2600px, so its columns fit the dock. */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table
          aria-label="Broker summary"
          className="w-full text-[12px] whitespace-nowrap @min-[162.5rem]/inventory:text-[13px] [&_td]:px-1.5 [&_td]:py-1 [&_td]:text-right @min-[162.5rem]/inventory:[&_td]:px-2 [&_td:last-child]:pr-0 [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-right [&_th]:font-medium [&_th]:text-muted-foreground @min-[162.5rem]/inventory:[&_th]:px-2 [&_th:first-child]:pl-0 [&_th:first-child]:text-left [&_th:last-child]:pr-0 [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:bg-card [&_tr]:border-b [&_tr]:border-border"
        >
          <thead>
            <tr>
              {COLUMNS.map(({ column, label }) => (
                <SortHeader
                  key={column}
                  column={column}
                  label={
                    column === "net"
                      ? Effect.runSync(netHeader(measure))
                      : label
                  }
                  sort={sort}
                  onSort={onSort}
                />
              ))}
            </tr>
          </thead>
          <tbody className="num">
            {sorted.map((row) => {
              const color = colors.get(row.key)
              return (
                <tr
                  key={row.key}
                  onClick={() => onToggle(row)}
                  onPointerEnter={() => onFocus(row.key)}
                  onPointerLeave={() => onFocus(undefined)}
                  className="hover:bg-elevated cursor-pointer"
                >
                  <th scope="row" className="font-sans">
                    <button
                      type="button"
                      aria-pressed={pressed.has(row.key)}
                      className={cn(
                        "inline-flex items-center gap-1.5",
                        color !== undefined && "font-semibold",
                        kFocus
                      )}
                    >
                      <span
                        aria-hidden
                        style={{ background: color }}
                        className={cn(
                          "size-2 rounded-[2px]",
                          color === undefined && "border border-border"
                        )}
                      />
                      <BrokerTag
                        broker={row.broker}
                        investorType={row.investorType}
                      />
                    </button>
                  </th>
                  <td>{Effect.runSync(lots(row.buyLots))}</td>
                  <td>{Effect.runSync(averageCell(row.avgBuy))}</td>
                  <td>{Effect.runSync(lots(row.sellLots))}</td>
                  <td>{Effect.runSync(averageCell(row.avgSell))}</td>
                  <td className={Effect.runSync(toneClass(row.net))}>
                    {Effect.runSync(netCell(row.net, measure))}
                  </td>
                  <td>{Effect.runSync(plain(row.freq))}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {Effect.runSync(footerLine(footer))}
      </p>
    </section>
  )
}
