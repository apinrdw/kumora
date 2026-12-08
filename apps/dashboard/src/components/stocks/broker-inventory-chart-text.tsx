// The Broker inventory chart's text copy (spec apinrdw/kumora#938): what the
// chart draws, visually hidden beside the drawing for a screen reader. The
// plotted lines with their last values, the gap days, the selection, the
// last close, the hovered or pinned day and the crosshair's price. It
// reads the chart's props, never its drawing, so the SVG chart and the
// canvas chart that replaces it carry the same copy, and e2e reads it.
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { Fragment } from "react"

import { netCell } from "@/components/stocks/broker-summary"
import {
  gapRuns,
  lastClose,
  type Line,
  type Measure,
} from "@/lib/broker-inventory"
import { count, price, shortDay } from "@/lib/format"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// A span of axis days, first and last, and a plotted line's running net per
// axis day, as the chart takes them.
type DaySpan = readonly [first: number, last: number]
type PlottedLine = Line & { readonly values: ReadonlyArray<number> }

function Day({ date }: { date: WibDate | undefined }) {
  if (date === undefined) return null
  return <time dateTime={date}>{Effect.runSync(shortDay(date))}</time>
}

// A span of days: one day alone, or its first and last.
function Days({
  days,
  span: [first, last],
}: {
  days: ReadonlyArray<WibDate>
  span: DaySpan
}) {
  return first === last ? (
    <Day date={days[first]} />
  ) : (
    <>
      <Day date={days[first]} /> – <Day date={days[last]} />
    </>
  )
}

export function BrokerInventoryChartText({
  days,
  built,
  candles,
  lines,
  measure,
  marked,
  pinned,
  selection,
  pointerPrice,
}: {
  days: ReadonlyArray<WibDate>
  built: ReadonlyArray<boolean>
  candles: CandleColumns
  lines: ReadonlyArray<PlottedLine>
  measure: Measure
  marked: number | undefined
  pinned: boolean
  selection: DaySpan | undefined
  // The price under the pointer, while it is over the net plot.
  pointerPrice: string | undefined
}) {
  const gaps = Effect.runSync(gapRuns(built))
  const last = Effect.runSync(lastClose(candles))
  return (
    <div
      role="group"
      aria-label="Broker inventory chart as text"
      className="sr-only"
    >
      <ul aria-label="Plotted lines">
        {lines.map(({ key, broker, investorType, values }) => (
          <li key={key}>
            {broker}
            {investorType === undefined ? "" : ` [${investorType}]`}{" "}
            {Effect.runSync(netCell(values.at(-1) ?? 0, measure))}
          </li>
        ))}
      </ul>
      <p>
        Gap days:{" "}
        {gaps.length === 0
          ? "none"
          : gaps.map((run, at) => (
              <Fragment key={run[0]}>
                {at > 0 && ", "}
                <Days days={days} span={run} />
              </Fragment>
            ))}
      </p>
      <p>
        Selection:{" "}
        {selection === undefined ? (
          "none"
        ) : (
          <>
            <Days days={days} span={selection} />,{" "}
            {Effect.runSync(
              count(selection[1] - selection[0] + 1, "day", "days")
            )}
          </>
        )}
      </p>
      {last !== undefined && (
        <p>
          Last close: {Effect.runSync(price(last.close))},{" "}
          {last.rising ? "up" : "down"}
        </p>
      )}
      {marked !== undefined && (
        <p>
          {pinned ? "Pinned" : "Hovered"} day: <Day date={days[marked]} />
        </p>
      )}
      {pointerPrice !== undefined && <p>Crosshair price: {pointerPrice}</p>}
    </div>
  )
}
