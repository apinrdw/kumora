// The Broker inventory chart's text copy (spec apinrdw/kumora#938): what the
// chart draws, visually hidden beside the drawing for a screen reader. The
// plotted lines with their last values, the gap days, the days in view, the
// selection, the last close, the hovered or pinned day and the crosshair's price. It
// reads the chart's props, never its drawing, so the SVG chart and the
// canvas chart that replaces it carry the same copy, and e2e reads it.
// Each candle is a link to its day in Market Live Waves, as the SVG's
// candles were: the canvas has none.
import type { StockCode, WibDate } from "@workspace/relay"
import { Link } from "@tanstack/react-router"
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

/** O 9,150 H 9,400 L 9,100 C 9,350 */
const ohlc = (candles: CandleColumns, k: number) =>
  Effect.runSync(
    Effect.all(
      (["open", "high", "low", "close"] as const).map((side) =>
        Effect.map(
          price(candles[side][k] ?? 0),
          (text) => `${side[0]?.toUpperCase()} ${text}`
        )
      )
    )
  ).join(" ")

// Each built day's candle, a link to that recorded day in Market Live Waves,
// with its open, high, low and close.
function Candles({
  code,
  days,
  candles,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  candles: CandleColumns
}) {
  return (
    <ul aria-label="Candles">
      {candles.day.map((index, k) => {
        const day = days[index]
        if (day === undefined) return null
        return (
          <li key={day}>
            <Link
              to="/market-live"
              search={{ code, day }}
              aria-label={`Open ${Effect.runSync(shortDay(day))} in Market Live Waves`}
            >
              {Effect.runSync(shortDay(day))}
            </Link>{" "}
            {ohlc(candles, k)}
          </li>
        )
      })}
    </ul>
  )
}

// The runs of gap days.
function GapDays({
  days,
  built,
}: {
  days: ReadonlyArray<WibDate>
  built: ReadonlyArray<boolean>
}) {
  const gaps = Effect.runSync(gapRuns(built))
  return (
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
  )
}

// The Avg lines on the price axis, by their tags.
function AvgLines({
  avgLines,
}: {
  avgLines: ReadonlyArray<{ readonly label: string }>
}) {
  if (avgLines.length === 0) return <p>Avg lines: none</p>
  return (
    <ul aria-label="Avg lines">
      {avgLines.map(({ label }) => (
        <li key={label}>{label}</li>
      ))}
    </ul>
  )
}

export function BrokerInventoryChartText({
  code,
  days,
  built,
  candles,
  lines,
  measure,
  marked,
  pinned,
  selection,
  inView,
  pointerPrice,
  avgLines,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  built: ReadonlyArray<boolean>
  candles: CandleColumns
  lines: ReadonlyArray<PlottedLine>
  measure: Measure
  marked: number | undefined
  pinned: boolean
  selection: DaySpan | undefined
  // The first and last day the chart shows.
  inView: DaySpan | undefined
  // The price under the pointer, while it is over the net plot.
  pointerPrice: string | undefined
  // The Avg lines shown on the price axis, by their tags.
  avgLines: ReadonlyArray<{ readonly label: string }>
}) {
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
      <GapDays days={days} built={built} />
      {inView !== undefined && (
        <p>
          In view: <Days days={days} span={inView} />,{" "}
          {Effect.runSync(count(inView[1] - inView[0] + 1, "day", "days"))}
        </p>
      )}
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
      <AvgLines avgLines={avgLines} />
      <Candles code={code} days={days} candles={candles} />
    </div>
  )
}
