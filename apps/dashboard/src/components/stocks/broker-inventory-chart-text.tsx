// The Broker inventory chart's text copy (spec apinrdw/kumora#938): what the
// chart draws, visually hidden beside the drawing for a screen reader. The
// plotted lines with their last values, the Scale, the gap days, the ex-dates, the days in view, the
// selection, the last close, the hovered or pinned day and the crosshair's price. It
// reads the chart's props, never its drawing, so the SVG chart and the
// canvas chart that replaces it carry the same copy, and e2e reads it.
// Each candle is a link to its day in Market Ocean, as the SVG's
// candles were: the canvas has none. A candle's link shows over the chart
// while it has focus, so a keyboard shows where it is.
import type { StockCode, WibDate } from "@workspace/relay"
import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { Fragment, memo } from "react"

import { kFocus } from "@/components/k/styles"
import { netCell } from "@/components/stocks/broker-summary"
import {
  candleAt,
  candleFigures,
  type DaySpan,
  exDateMarks,
  gapRuns,
  lastClose,
  type Line,
  lineName,
  type NetAxis,
} from "@/lib/broker-inventory"
import type { Scale } from "@/lib/inventory-view"
import { count, price, shortDay } from "@/lib/format"
import type {
  BrokerInventoryRead,
  CandleColumns,
} from "@/server/broker-totals/inventory"

// A plotted line's running net per axis day, as the chart takes them.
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

const SCALE_COPY = {
  own: "Own range, each line from its own low to its high",
  shared: "Shared, every line on the net axis",
} satisfies Record<Scale, string>

/** O 9,150 H 9,400 L 9,100 C 9,350 */
const ohlc = (candles: CandleColumns, k: number) =>
  Effect.map(Effect.flatMap(candleAt(candles, k), candleFigures), (figures) =>
    figures.map(({ letter, text }) => `${letter} ${text}`).join(" ")
  )

// Each built day's candle, a link to that recorded day in Market Ocean,
// with its open, high, low and close. Visually hidden but for the one with
// focus, which shows at the bottom of the plot. A memo: the text copy is
// drawn again for each price the pointer passes, and this is a link a day.
const Candles = memo(function Candles({
  code,
  days,
  candles,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  candles: CandleColumns
}) {
  return (
    <ul
      aria-label="Candles"
      className="focus-within:bg-canvas sr-only focus-within:pointer-events-auto focus-within:not-sr-only focus-within:absolute focus-within:bottom-[22%] focus-within:left-1/2 focus-within:z-10 focus-within:-translate-x-1/2 focus-within:rounded-sm focus-within:border focus-within:border-border focus-within:px-2 focus-within:py-1 focus-within:text-[12px] focus-within:whitespace-nowrap focus-within:text-muted-foreground [&>li:not(:focus-within)]:sr-only"
    >
      {candles.day.map((index, k) => {
        const day = days[index]
        if (day === undefined) return null
        return (
          <li key={day}>
            <Link
              to="/market-ocean"
              search={{ code, day }}
              aria-label={`Open ${Effect.runSync(shortDay(day))} in Market Ocean`}
              className={cn(
                "font-semibold text-foreground underline underline-offset-[3px]",
                kFocus
              )}
            >
              {Effect.runSync(shortDay(day))}
            </Link>{" "}
            {Effect.runSync(ohlc(candles, k))}
          </li>
        )
      })}
    </ul>
  )
})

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

// The drag selection's days and how many, or none.
function Selection({
  days,
  selection,
}: {
  days: ReadonlyArray<WibDate>
  selection: DaySpan | undefined
}) {
  return (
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
  )
}

// Each ex-date's marker: its day and tag.
function ExDates({
  days,
  exDates,
}: {
  days: ReadonlyArray<WibDate>
  exDates: BrokerInventoryRead["exDates"]
}) {
  const marks = Effect.runSync(exDateMarks(days, exDates))
  if (marks.length === 0) return <p>Ex-dates: none</p>
  return (
    <ul aria-label="Ex-dates">
      {marks.map(({ day, tag }) => (
        <li key={day}>
          <Day date={days[day]} /> {tag}
        </li>
      ))}
    </ul>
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
  netAxis,
  marked,
  pinned,
  selection,
  inView,
  pointerPrice,
  avgLines,
  exDates,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  built: ReadonlyArray<boolean>
  candles: CandleColumns
  lines: ReadonlyArray<PlottedLine>
  netAxis: NetAxis
  marked: number | undefined
  pinned: boolean
  selection: DaySpan | undefined
  // The first and last day the chart shows.
  inView: DaySpan | undefined
  // The price under the pointer, while it is over the net plot.
  pointerPrice: string | undefined
  // The Avg lines shown on the price axis, by their tags.
  avgLines: ReadonlyArray<{ readonly label: string }>
  // The read's ex-dates, each marked with its corporate action.
  exDates: BrokerInventoryRead["exDates"]
}) {
  const last = Effect.runSync(lastClose(candles))
  return (
    // Over the plot, so a focused candle's link can show there.
    <div
      role="group"
      aria-label="Broker inventory chart as text"
      className="pointer-events-none absolute inset-0"
    >
      <div className="sr-only">
        <ul aria-label="Plotted lines">
          {lines.map((line) => (
            <li key={line.key}>
              {Effect.runSync(lineName(line))}{" "}
              {Effect.runSync(
                netCell(line.values.at(-1) ?? 0, netAxis.measure)
              )}
            </li>
          ))}
        </ul>
        <p>Scale: {SCALE_COPY[netAxis.scale]}</p>
        <GapDays days={days} built={built} />
        <ExDates days={days} exDates={exDates} />
        {inView !== undefined && (
          <p>
            In view: <Days days={days} span={inView} />,{" "}
            {Effect.runSync(count(inView[1] - inView[0] + 1, "day", "days"))}
          </p>
        )}
        <Selection days={days} selection={selection} />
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
      </div>
      <Candles code={code} days={days} candles={candles} />
    </div>
  )
}
