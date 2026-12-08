// The Broker inventory tab's chart (spec apinrdw/kumora#437, "Dashboard: the
// stock page"; redrawn NeoBDM-style by spec apinrdw/kumora#925, "Chart"):
// each plotted broker's running net, one point per day of the axis, labelled
// at its end, over a zero line. A day that isn't built, a gap day, is an
// amber dashed band the lines cross dotted. Over the lines, the code's daily
// candles at full strength on a right-hand price axis, hollow when up; its
// daily volume in a strip of its own underneath (apinrdw/kumora#421,
// "Amended 2026-11-16"). A candle's body opens that recorded day in Market
// Live Waves. The pointer reads a day: hovering one, a click on empty space
// pinning it, a drag selecting days, which the selection shades teal. Tags
// on the axes read the last close and the crosshair's price and day; an axis
// label too close to a tag is left out.
//
// An SVG of layers over one frame: the frame maps day indexes, nets, prices
// and volumes to pixels, and each layer draws from it alone.
import type { StockCode, WibDate } from "@workspace/relay"
import { Link } from "@tanstack/react-router"
import { Effect } from "effect"
import {
  memo,
  type PointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { BrokerInventoryChartText } from "@/components/stocks/broker-inventory-chart-text"
import {
  gapRuns,
  lastClose,
  type Line,
  type Measure,
} from "@/lib/broker-inventory"
import { compact, SIGN_INK, price, shortDay, sign } from "@/lib/format"
import { labelPrices, priceLabel } from "@/lib/price-axis"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// One plotted line: its running net per axis day.
export interface InventoryLine extends Line {
  readonly color: string
  readonly values: ReadonlyArray<number>
}

// The SVG's height until its container is measured, and the margins around
// the plot: net labels on the left, the lines' broker codes and investor
// types then prices on the right, day labels below.
const HEIGHT = 420
const LEFT = 64
const RIGHT = 84
const TOP = 16
const BOTTOM = 24
// The volume strip's share of the chart's height under the plot, and the
// space above it.
const VOLUME = 0.15
const VOLUME_GAP = 10
// `labelPrices` keeps labels 13 px apart; the price axis asks it for a
// pane this many times shorter, so its labels sit about 52 px apart.
const PRICE_LABEL_SPREAD = 4
// The price range's margin above and below, as a share of it, so no
// candle touches the plot's edge; a flat range gets 1% of its price.
const PRICE_PAD = 0.06
// A candle body's and volume bar's share of its day's step, up to a most
// width, and a body's least height.
const BODY = 0.6
const BODY_MAX = 12
const BODY_MIN = 2
// Until the container is measured, as on the server.
const DEFAULT_WIDTH = 900
const NET_TICKS = 5
const DAY_TICKS = 8
// A band's "gap" label runs across it from this many px wide, and
// down it from a day's 12 px; a narrower band has none.
const BAND_LABEL = 56
const BAND_LABEL_DOWN = 12
// End labels this close apart are nudged apart.
const LABEL_GAP = 11
// A press that moves further than this many px is a drag, not a click.
const DRAG = 4
// A price tag's size at the right edge, and a date tag's under the plot.
const PRICE_TAG_WIDTH = 50
const DATE_TAG_WIDTH = 54
const TAG_HEIGHT = 16
// A price label this close to a price tag's middle is left out, as is a day
// label this close to the date tag's.
const PRICE_TAG_CLEAR = 14
const DATE_TAG_CLEAR = 56
// The volume strip's label sits this far under its top, and a net label
// this close to it is left out: the lowest one, a bit above the strip.
const VOLUME_LABEL_DOWN = 8
const VOLUME_LABEL_CLEAR = 16

// A span of axis days, first and last.
export type DaySpan = readonly [first: number, last: number]

// The pixels one chart lays its layers out in.
interface ChartFrame {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  // One day's width on the axis.
  readonly step: number
  readonly x: (day: number) => number
  // A candle body's and a volume bar's width, centred on `x`.
  readonly bar: number
  readonly y: (net: number) => number
  readonly netTicks: ReadonlyArray<number>
  // The price axis, over the same plot as the nets.
  readonly priceY: (price: number) => number
  // The price at a y on the plot.
  readonly priceAt: (y: number) => number
  readonly priceTicks: ReadonlyArray<number>
  // The volume strip under the plot; a bar's height for a volume.
  readonly volumeTop: number
  readonly volumeBottom: number
  readonly volumeHeight: (volume: number) => number
  readonly maxVolume: number
}

// A round step near span / count: 1, 2 or 5 times a power of ten.
const niceStep = (span: number, count: number) =>
  Effect.sync(() => {
    const raw = span / count
    const power = 10 ** Math.floor(Math.log10(raw))
    const unit = raw / power
    return power * (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10)
  })

const chartFrame = Effect.fnUntraced(function* (
  { width, height }: Size,
  days: number,
  lines: ReadonlyArray<InventoryLine>,
  candles: CandleColumns
) {
  let low = 0
  let high = 0
  for (const { values } of lines)
    for (const value of values) {
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  const tick = high === low ? 1 : yield* niceStep(high - low, NET_TICKS)
  const bottomNet = Math.floor(low / tick) * tick
  const topNet = Math.ceil(high / tick) * tick || tick
  const netTicks: Array<number> = []
  for (let net = bottomNet; net <= topNet + tick / 2; net += tick)
    netTicks.push(net)
  const right = width - RIGHT
  const volume = Math.round(height * VOLUME)
  const volumeBottom = height - BOTTOM
  const volumeTop = volumeBottom - volume
  const bottom = volumeTop - VOLUME_GAP
  const step = (right - LEFT) / Math.max(1, days)
  const lowPrice = Math.min(...candles.low)
  const highPrice = Math.max(...candles.high)
  const pad =
    highPrice > lowPrice
      ? (highPrice - lowPrice) * PRICE_PAD
      : Math.max(1, highPrice * 0.01)
  const bottomPrice = lowPrice - pad
  const topPrice = highPrice + pad
  const priceTicks =
    candles.day.length === 0
      ? []
      : yield* labelPrices({
          bottom: bottomPrice,
          top: topPrice,
          height: (bottom - TOP) / PRICE_LABEL_SPREAD,
        })
  const maxVolume = Math.max(0, ...candles.volume)
  return {
    width,
    height,
    left: LEFT,
    right,
    top: TOP,
    bottom,
    step,
    // A day sits mid-step, so a band is its whole step.
    x: (day: number) => LEFT + step * (day + 0.5),
    bar: Math.min(BODY_MAX, Math.max(1, step * BODY)),
    y: (net: number) =>
      TOP + ((topNet - net) * (bottom - TOP)) / (topNet - bottomNet),
    netTicks,
    priceY: (at: number) =>
      TOP + ((topPrice - at) * (bottom - TOP)) / (topPrice - bottomPrice),
    priceAt: (y: number) =>
      topPrice - ((y - TOP) * (topPrice - bottomPrice)) / (bottom - TOP),
    priceTicks,
    volumeTop,
    volumeBottom,
    volumeHeight: (at: number) =>
      maxVolume > 0 ? (at / maxVolume) * volume : 0,
    maxVolume,
  } satisfies ChartFrame
})

/** −1.2 K, +350 */
const netLabel = Effect.fnUntraced(function* (net: number) {
  return (yield* sign(net)) + (yield* compact(net))
})

// Each line's end label y, nudged apart where two would overlap, in the
// lines' order.
const labelYs = Effect.fnUntraced(function* (ends: ReadonlyArray<number>) {
  const order = ends.map((y, line) => ({ y, line })).sort((a, b) => a.y - b.y)
  for (let at = 1; at < order.length; at++) {
    const above = order[at - 1]
    const here = order[at]
    if (above && here && here.y - above.y < LABEL_GAP)
      here.y = above.y + LABEL_GAP
  }
  const ys: Array<number> = []
  for (const { y, line } of order) ys[line] = y
  return ys
})

interface Size {
  readonly width: number
  readonly height: number
}

// The container's size, measured; its height while it has none, the default.
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({
    width: DEFAULT_WIDTH,
    height: HEIGHT,
  })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({
        width: Math.max(320, Math.round(width)),
        height: height > 0 ? Math.round(height) : HEIGHT,
      })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

// Whether `at` sits further than `clear` px from every tag.
const clearOf = (at: number, tags: ReadonlyArray<number>, clear: number) =>
  Effect.sync(() => tags.every((tag) => Math.abs(at - tag) > clear))

// The y of a net label's text, and of the volume strip's label's.
const netLabelY = (frame: ChartFrame, net: number) =>
  Effect.sync(() => frame.y(net) + 3)
const volumeLabelY = (frame: ChartFrame) =>
  Effect.sync(() => frame.volumeTop + VOLUME_LABEL_DOWN)

// Whether the volume strip has its label: it has volume, and the lowest net
// label isn't 0, which keeps its place over it.
const volumeLabelled = Effect.fnUntraced(function* (frame: ChartFrame) {
  if (frame.maxVolume <= 0) return false
  const lowest = frame.netTicks[0]
  return !(
    lowest === 0 &&
    !(yield* clearOf(
      yield* netLabelY(frame, 0),
      [yield* volumeLabelY(frame)],
      VOLUME_LABEL_CLEAR
    ))
  )
})

// The net labels drawn: those clear of the volume strip's label, when it
// has one.
const netLabels = Effect.fnUntraced(function* (frame: ChartFrame) {
  const volume = (yield* volumeLabelled(frame))
    ? [yield* volumeLabelY(frame)]
    : []
  const labels: Array<number> = []
  for (const net of frame.netTicks)
    if (
      yield* clearOf(yield* netLabelY(frame, net), volume, VOLUME_LABEL_CLEAR)
    )
      labels.push(net)
  return labels
})

const GapBands = memo(function GapBands({
  frame,
  built,
}: {
  frame: ChartFrame
  built: ReadonlyArray<boolean>
}) {
  const runs = useMemo(() => Effect.runSync(gapRuns(built)), [built])
  return (
    <g>
      {runs.map(([first, last]) => {
        const x = frame.x(first) - frame.step / 2
        const width = frame.step * (last - first + 1)
        return (
          <g key={first} data-gap="">
            <rect
              x={x}
              y={frame.top}
              width={width}
              height={frame.volumeBottom - frame.top}
              strokeDasharray="2 3"
              className="fill-warning/15 stroke-warning/50"
            />
            <title>gap</title>
            {width >= BAND_LABEL ? (
              <text
                x={x + width / 2}
                y={frame.top + 10}
                textAnchor="middle"
                className="fill-warning text-[10px]"
              >
                gap
              </text>
            ) : width >= BAND_LABEL_DOWN ? (
              <text
                transform={`translate(${x + width / 2 + 3},${frame.top + 6}) rotate(90)`}
                className="fill-warning text-[10px]"
              >
                gap
              </text>
            ) : null}
          </g>
        )
      })}
    </g>
  )
})

// The days a selection or a drag covers, shaded; none without either.
function SelectionBand({
  frame,
  span,
}: {
  frame: ChartFrame
  span: DaySpan | undefined
}) {
  if (span === undefined) return null
  const [first, last] = span
  return (
    <rect
      data-selection=""
      pointerEvents="none"
      x={frame.x(first) - frame.step / 2}
      y={frame.top}
      width={frame.step * (last - first + 1)}
      height={frame.volumeBottom - frame.top}
      className="fill-primary/10 stroke-primary/40"
    />
  )
}

// A label on a filled tag, centred on (`x`, `y`).
function Tag({
  kind,
  x,
  y,
  width,
  label,
  className,
  ink,
}: {
  kind: "close" | "price" | "date"
  x: number
  y: number
  width: number
  label: string
  className: string
  ink: string
}) {
  return (
    <g data-tag={kind} pointerEvents="none">
      <rect
        x={x - width / 2}
        y={y - TAG_HEIGHT / 2}
        width={width}
        height={TAG_HEIGHT}
        rx={3}
        className={className}
      />
      <text
        x={x}
        y={y + 3.5}
        textAnchor="middle"
        className={`${ink} text-[10px] font-semibold tabular-nums`}
      >
        {label}
      </text>
    </g>
  )
}

// A price tag at the right edge, over the price axis.
const priceTagX = (frame: ChartFrame) =>
  Effect.sync(() => frame.width - PRICE_TAG_WIDTH / 2)

// A date tag's middle under a day, kept inside the chart.
const dateTagX = (frame: ChartFrame, day: number) =>
  Effect.sync(() =>
    Math.min(
      frame.width - DATE_TAG_WIDTH / 2,
      Math.max(DATE_TAG_WIDTH / 2, frame.x(day))
    )
  )

// The hovered or pinned day's crosshair, with its date tagged under the
// plot.
function DayMarker({
  frame,
  day,
  date,
  pinned,
}: {
  frame: ChartFrame
  day: number
  date: WibDate
  pinned: boolean
}) {
  return (
    <g>
      <line
        data-marker={pinned ? "pinned" : "hover"}
        pointerEvents="none"
        x1={frame.x(day)}
        x2={frame.x(day)}
        y1={frame.top}
        y2={frame.volumeBottom}
        strokeDasharray={pinned ? undefined : "3 3"}
        className={pinned ? "stroke-primary" : "stroke-secondary-text"}
      />
      <Tag
        kind="date"
        x={Effect.runSync(dateTagX(frame, day))}
        y={frame.height - 11}
        width={DATE_TAG_WIDTH}
        label={Effect.runSync(shortDay(date))}
        className="fill-elevated stroke-strong"
        ink="fill-foreground"
      />
    </g>
  )
}

// The pointer's price: a dashed line across the plot, tagged at the right.
function PriceCrosshair({ frame, y }: { frame: ChartFrame; y: number }) {
  return (
    <g>
      <line
        pointerEvents="none"
        x1={frame.left}
        x2={frame.right}
        y1={y}
        y2={y}
        strokeDasharray="3 3"
        className="stroke-secondary-text"
      />
      <Tag
        kind="price"
        x={Effect.runSync(priceTagX(frame))}
        y={y}
        width={PRICE_TAG_WIDTH}
        label={Effect.runSync(priceLabel(frame.priceAt(y)))}
        className="fill-elevated stroke-strong"
        ink="fill-foreground"
      />
    </g>
  )
}

// The last close: a dotted line across the plot, tagged at the right in
// the colour of its move.
function CloseTag({
  frame,
  close,
  rising,
}: {
  frame: ChartFrame
  close: number
  rising: boolean
}) {
  const y = frame.priceY(close)
  const ink = SIGN_INK[rising ? "positive" : "negative"]
  return (
    <g>
      <line
        pointerEvents="none"
        x1={frame.left}
        x2={frame.right}
        y1={y}
        y2={y}
        strokeDasharray="1 3"
        strokeOpacity={0.7}
        className={ink.stroke}
      />
      <Tag
        kind="close"
        x={Effect.runSync(priceTagX(frame))}
        y={y}
        width={PRICE_TAG_WIDTH}
        label={Effect.runSync(price(close))}
        className={ink.fill}
        ink="fill-canvas"
      />
    </g>
  )
}

// Each net tick's grid line, and its label unless it would touch the
// volume strip's.
const NetAxis = memo(function NetAxis({ frame }: { frame: ChartFrame }) {
  const labels = useMemo(() => Effect.runSync(netLabels(frame)), [frame])
  return (
    <g data-net-axis="">
      {frame.netTicks.map((net) => (
        <g key={net}>
          <line
            x1={frame.left}
            x2={frame.right}
            y1={frame.y(net)}
            y2={frame.y(net)}
            className={net === 0 ? "stroke-muted-foreground" : "stroke-grid"}
            data-zero={net === 0 ? "" : undefined}
          />
          {labels.includes(net) && (
            <text
              x={frame.left - 6}
              y={Effect.runSync(netLabelY(frame, net))}
              textAnchor="end"
              className="fill-muted-foreground text-[10px] tabular-nums"
            >
              {Effect.runSync(netLabel(net))}
            </text>
          )}
        </g>
      ))}
    </g>
  )
})

// The price labels, less any too close to a tag's y.
function PriceAxis({
  frame,
  tags,
}: {
  frame: ChartFrame
  tags: ReadonlyArray<number>
}) {
  return (
    <g data-price-axis="">
      {frame.priceTicks
        .filter((at) =>
          Effect.runSync(clearOf(frame.priceY(at), tags, PRICE_TAG_CLEAR))
        )
        .map((at) => (
          <text
            key={at}
            x={frame.width - 4}
            y={frame.priceY(at) + 3}
            textAnchor="end"
            className="fill-muted-foreground text-[10px] tabular-nums"
          >
            {Effect.runSync(price(at))}
          </text>
        ))}
    </g>
  )
}

const rising = (candles: CandleColumns, k: number) =>
  Effect.sync(() => (candles.close[k] ?? 0) >= (candles.open[k] ?? 0))

/** Nov 13 · O 9,150 H 9,400 L 9,100 C 9,350 */
const candleTitle = Effect.fnUntraced(function* (
  day: WibDate,
  candles: CandleColumns,
  k: number
) {
  const figure = (label: string, at: number | undefined) =>
    Effect.map(price(at ?? 0), (text) => `${label} ${text}`)
  const figures = yield* Effect.all([
    figure("O", candles.open[k]),
    figure("H", candles.high[k]),
    figure("L", candles.low[k]),
    figure("C", candles.close[k]),
  ])
  return `${yield* shortDay(day)} · ${figures.join(" ")}`
})

// Each built day's candle, a link to that recorded day in Market Live Waves:
// hollow when it closes at or over its open, filled when under.
const Candles = memo(function Candles({
  frame,
  code,
  days,
  candles,
}: {
  frame: ChartFrame
  code: StockCode
  days: ReadonlyArray<WibDate>
  candles: CandleColumns
}) {
  return (
    <g data-candles="">
      {candles.day.map((index, k) => {
        const day = days[index]
        if (day === undefined) return null
        const x = frame.x(index)
        const open = frame.priceY(candles.open[k] ?? 0)
        const close = frame.priceY(candles.close[k] ?? 0)
        const height = Math.max(BODY_MIN, Math.abs(open - close))
        const up = Effect.runSync(rising(candles, k))
        return (
          <g key={day} className={SIGN_INK[up ? "positive" : "negative"].text}>
            <line
              x1={x}
              x2={x}
              y1={frame.priceY(candles.high[k] ?? 0)}
              y2={frame.priceY(candles.low[k] ?? 0)}
              stroke="currentColor"
            />
            <Link
              to="/market-live"
              search={{ code, day }}
              aria-label={`Open ${Effect.runSync(shortDay(day))} in Market Live Waves`}
              className="cursor-pointer"
            >
              <rect
                x={x - frame.bar / 2}
                y={(open + close) / 2 - height / 2}
                width={frame.bar}
                height={height}
                stroke="currentColor"
                {...(up
                  ? { className: "fill-card" }
                  : { fill: "currentColor" })}
              />
              <title>{Effect.runSync(candleTitle(day, candles, k))}</title>
            </Link>
          </g>
        )
      })}
    </g>
  )
})

const VolumeBars = memo(function VolumeBars({
  frame,
  candles,
}: {
  frame: ChartFrame
  candles: CandleColumns
}) {
  return (
    <g>
      <line
        x1={frame.left}
        x2={frame.right}
        y1={frame.volumeBottom}
        y2={frame.volumeBottom}
        className="stroke-grid"
      />
      {Effect.runSync(volumeLabelled(frame)) && (
        <text
          data-volume-label=""
          x={frame.left - 6}
          y={Effect.runSync(volumeLabelY(frame))}
          textAnchor="end"
          className="fill-muted-foreground text-[10px] tabular-nums"
        >
          {Effect.runSync(compact(frame.maxVolume))}
        </text>
      )}
      {candles.day.map((index, k) => {
        const height = frame.volumeHeight(candles.volume[k] ?? 0)
        return (
          <rect
            key={index}
            data-volume={index}
            x={frame.x(index) - frame.bar / 2}
            y={frame.volumeBottom - height}
            width={frame.bar}
            height={height}
            fillOpacity={0.55}
            className={
              SIGN_INK[
                Effect.runSync(rising(candles, k)) ? "positive" : "negative"
              ].fill
            }
          />
        )
      })}
    </g>
  )
})

// Every few days' label, less any too close to the date tag's x.
function DayAxis({
  frame,
  days,
  tag,
}: {
  frame: ChartFrame
  days: ReadonlyArray<WibDate>
  tag: number | undefined
}) {
  const every = Math.max(1, Math.ceil(days.length / DAY_TICKS))
  const tags = tag === undefined ? [] : [tag]
  return (
    <g data-day-axis="">
      {days.map((day, index) =>
        index % every === 0 &&
        Effect.runSync(clearOf(frame.x(index), tags, DATE_TAG_CLEAR)) ? (
          <text
            key={day}
            x={frame.x(index)}
            y={frame.height - 8}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {Effect.runSync(shortDay(day))}
          </text>
        ) : null
      )}
    </g>
  )
}

const BrokerLines = memo(function BrokerLines({
  frame,
  built,
  lines,
}: {
  frame: ChartFrame
  built: ReadonlyArray<boolean>
  lines: ReadonlyArray<InventoryLine>
}) {
  const ends = useMemo(
    () =>
      Effect.runSync(
        labelYs(lines.map(({ values }) => frame.y(values.at(-1) ?? 0)))
      ),
    [frame, lines]
  )
  return (
    <g>
      {lines.map(({ key, broker, investorType, color, values }, line) => {
        let solid = ""
        let dotted = ""
        for (let day = 1; day < values.length; day++) {
          const segment = `M${frame.x(day - 1)},${frame.y(values[day - 1] ?? 0)}L${frame.x(day)},${frame.y(values[day] ?? 0)}`
          if (built[day] && built[day - 1]) solid += segment
          else dotted += segment
        }
        return (
          <g
            key={key}
            data-broker={broker}
            data-investor-type={investorType}
            style={{ color }}
            pointerEvents="none"
          >
            <path
              d={solid}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
            />
            <path
              d={dotted}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.2}
              strokeDasharray="2 3"
              opacity={0.7}
            />
            <text
              x={frame.right + 4}
              y={(ends[line] ?? 0) + 3}
              fill="currentColor"
              className="text-[10px] font-semibold"
            >
              <tspan>{broker}</tspan>
              {investorType !== undefined && (
                <tspan dx={2} className="font-medium">
                  [{investorType}]
                </tspan>
              )}
            </text>
          </g>
        )
      })}
    </g>
  )
})

// `y` when it lies on the net plot.
const overPlot = (frame: ChartFrame, y: number | undefined) =>
  Effect.sync(() =>
    y !== undefined && y >= frame.top && y <= frame.bottom ? y : undefined
  )

// The price under the pointer's `y`, labelled, while it is over the net plot
// of a chart with candles.
const pointerPrice = Effect.fnUntraced(function* (
  frame: ChartFrame,
  candles: CandleColumns,
  y: number | undefined
) {
  const over = yield* overPlot(frame, y)
  if (candles.close.length === 0 || over === undefined) return undefined
  return yield* priceLabel(frame.priceAt(over))
})

// The price and day axes with the tags over them: the last close, and the
// crosshair's day and the pointer's price. An axis label too close to a tag
// is left out.
function AxesAndTags({
  frame,
  days,
  candles,
  marked,
  pinned,
  pointerY,
}: {
  frame: ChartFrame
  days: ReadonlyArray<WibDate>
  candles: CandleColumns
  marked: number | undefined
  pinned: boolean
  pointerY: number | undefined
}) {
  const last = useMemo(() => Effect.runSync(lastClose(candles)), [candles])
  const markedDay = marked === undefined ? undefined : days[marked]
  // The pointer's price shows only over the net plot, and only with candles.
  const priceY =
    last === undefined ? undefined : Effect.runSync(overPlot(frame, pointerY))
  const priceTags = [last && frame.priceY(last.close), priceY].filter(
    (y) => y !== undefined
  )
  const dateX = markedDay && Effect.runSync(dateTagX(frame, marked ?? 0))
  return (
    <>
      <PriceAxis frame={frame} tags={priceTags} />
      <DayAxis frame={frame} days={days} tag={dateX} />
      {last !== undefined && (
        <CloseTag frame={frame} close={last.close} rising={last.rising} />
      )}
      {marked !== undefined && markedDay !== undefined && (
        <DayMarker
          frame={frame}
          day={marked}
          date={markedDay}
          pinned={pinned}
        />
      )}
      {priceY !== undefined && <PriceCrosshair frame={frame} y={priceY} />}
    </>
  )
}

export function BrokerInventoryChart({
  code,
  days,
  built,
  candles,
  lines,
  measure,
  marked,
  pinned,
  selection,
  onHover,
  onPin,
  onSelect,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  built: ReadonlyArray<boolean>
  candles: CandleColumns
  lines: ReadonlyArray<InventoryLine>
  // What the lines' nets count, for the text copy's last values.
  measure: Measure
  // The hovered or pinned day, marked with a crosshair.
  marked: number | undefined
  pinned: boolean
  selection: DaySpan | undefined
  onHover: (day: number | undefined) => void
  // A click on empty space.
  onPin: (day: number) => void
  onSelect: (span: DaySpan) => void
}) {
  const [ref, size] = useSize()
  const frame = useMemo(
    () => Effect.runSync(chartFrame(size, days.length, lines, candles)),
    [size, days.length, lines, candles]
  )
  // The press in progress: where it started, and whether it became a drag.
  const press = useRef<{ x: number; day: number; drag: boolean }>(undefined)
  // Set when a drag ends, so the click that follows neither pins nor opens
  // a candle's day.
  const dragged = useRef(false)
  const [drag, setDrag] = useState<DaySpan>()
  // The pointer's y on the chart, while it is over it.
  const [pointerY, setPointerY] = useState<number>()
  // The day under the pointer, from the SVG's rendered box, so it holds at
  // whatever width the SVG is drawn.
  const dayAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) * frame.width) / (box.width || 1)
    return Math.min(
      days.length - 1,
      Math.max(0, Math.floor((x - frame.left) / frame.step))
    )
  }
  const yAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return ((event.clientY - box.top) * frame.height) / (box.height || 1)
  }
  const ordered = (a: number, b: number): DaySpan => (a <= b ? [a, b] : [b, a])
  const crosshairPrice = Effect.runSync(pointerPrice(frame, candles, pointerY))
  return (
    // Its height follows the screen's, as variant A's chart does (spec
    // apinrdw/kumora#925), and grows taller beside the 2600px summary
    // column; the SVG is drawn at the size measured.
    <div
      ref={ref}
      className="h-[clamp(22.5rem,62svh,53.75rem)] w-full min-w-0 overflow-hidden @min-[162.5rem]/inventory:h-[min(70svh,65rem)]"
    >
      <svg
        width={frame.width}
        height={frame.height}
        role="img"
        aria-label="Broker inventory chart"
        className="block cursor-crosshair touch-pan-y select-none"
        onPointerDown={(event) => {
          dragged.current = false
          if (event.button !== 0) return
          press.current = { x: event.clientX, day: dayAt(event), drag: false }
        }}
        onPointerMove={(event) => {
          const day = dayAt(event)
          const current = press.current
          if (current !== undefined) {
            if (!current.drag && Math.abs(event.clientX - current.x) > DRAG) {
              current.drag = true
              // Only now: a captured press would also take a candle's
              // click away from its link.
              event.currentTarget.setPointerCapture(event.pointerId)
            }
            if (current.drag) {
              // A drag that wanders over the panels selects no text.
              document.getSelection()?.removeAllRanges()
              setDrag(ordered(current.day, day))
            }
          }
          setPointerY(yAt(event))
          onHover(day)
        }}
        onPointerUp={(event) => {
          const current = press.current
          press.current = undefined
          if (current === undefined) return
          if (current.drag) {
            dragged.current = true
            setDrag(undefined)
            onSelect(ordered(current.day, dayAt(event)))
          } else if (
            !(event.target instanceof Element && event.target.closest("a"))
          )
            // A press on empty space; a candle's body opens its day.
            onPin(dayAt(event))
        }}
        onPointerCancel={() => {
          press.current = undefined
          setDrag(undefined)
        }}
        onPointerLeave={() => {
          if (press.current?.drag === true) return
          setPointerY(undefined)
          onHover(undefined)
        }}
        onClickCapture={(event) => {
          if (!dragged.current) return
          dragged.current = false
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        <GapBands frame={frame} built={built} />
        {/* Catches the pointer on the plot's empty space. */}
        <rect
          x={frame.left}
          y={frame.top}
          width={frame.right - frame.left}
          height={frame.volumeBottom - frame.top}
          fill="transparent"
        />
        <SelectionBand frame={frame} span={drag ?? selection} />
        <NetAxis frame={frame} />
        <VolumeBars frame={frame} candles={candles} />
        <BrokerLines frame={frame} built={built} lines={lines} />
        <Candles frame={frame} code={code} days={days} candles={candles} />
        <AxesAndTags
          frame={frame}
          days={days}
          candles={candles}
          marked={marked}
          pinned={pinned}
          pointerY={pointerY}
        />
      </svg>
      <BrokerInventoryChartText
        days={days}
        built={built}
        candles={candles}
        lines={lines}
        measure={measure}
        marked={marked}
        pinned={pinned}
        selection={selection}
        pointerPrice={crosshairPrice}
      />
    </div>
  )
}
