// The Broker inventory tab's chart (spec apinrdw/kumora#437, "Dashboard: the
// stock page"; redrawn NeoBDM-style by spec apinrdw/kumora#925, "Chart"; on
// Lightweight Charts by spec apinrdw/kumora#938): each plotted broker's
// running net, one point per day of the axis, tagged on the net axis, over
// a zero line. A day that isn't built, a gap day, is an amber dashed band the
// lines cross dotted. Over the lines, the code's daily candles on a
// left-hand price axis, hollow when up; its daily volume in a pane of its
// own underneath. A candle's body opens that recorded day in Market Live
// Waves. The pointer reads a day: hovering one, a click on empty space
// pinning it, a drag selecting days, which the selection shades teal.
//
// This is the chart's frame and its text copy; the canvas inside is
// `broker-inventory-canvas.tsx`, drawn only in the browser.
import type { StockCode, WibDate } from "@workspace/relay"
import { ClientOnly } from "@tanstack/react-router"
import { Effect } from "effect"
import {
  Suspense,
  lazy,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"

import { BrokerInventoryChartText } from "@/components/stocks/broker-inventory-chart-text"
import type {
  AvgLine,
  DaySpan,
  Line,
  LineKey,
  NetAxis,
} from "@/lib/broker-inventory"
import type { PlotBox } from "@/components/stocks/broker-inventory-canvas"
import { viewInRange } from "@/lib/days-in-view"
import type { CandleColumns } from "@/server/broker-totals/inventory"

// Decision: Lightweight Charts runs only in the browser, in its own chunk
// (apps/dashboard/docs/adr/0025-lightweight-charts-runs-only-in-the-browser.md)
const BrokerInventoryCanvas = lazy(
  () => import("@/components/stocks/broker-inventory-canvas")
)

// One plotted line: its running net per axis day.
export interface InventoryLine extends Line {
  readonly color: string
  readonly values: ReadonlyArray<number>
}

// An Avg line on the price axis, in its line's colour (a CSS colour or
// variable).
export type ShownAvgLine = AvgLine & { readonly color: string }

// The legend's room on the plot, at its top left: clear of the price axis
// on the left and the net axis' tags on the right; on a plot narrower than
// 24rem, as on a phone, the legend may lie over the net axis, and folds off
// it. As wide as that room, for the
// legend's container queries, and as tall as the plot pane, above the
// volume: the legend is only as big as it needs, and scrolls its table past
// either bound.
function LegendFrame({
  plot,
  children,
}: {
  plot: PlotBox | undefined
  children: ReactNode
}) {
  const height = plot === undefined ? undefined : Math.max(0, plot.height - 12)
  return (
    <div
      className="@container/legend pointer-events-none absolute top-1.5 right-(--net-axis) z-10 @max-[24rem]/plot:right-1.5"
      style={
        {
          left: (plot?.left ?? 0) + 6,
          "--net-axis": `${(plot?.right ?? 0) + 6}px`,
          height,
        } as CSSProperties
      }
    >
      {children}
    </div>
  )
}

export function BrokerInventoryChart({
  code,
  days,
  range,
  built,
  candles,
  lines,
  netAxis,
  marked,
  pinned,
  selection,
  onHover,
  onPin,
  onSelect,
  avgLines,
  onFocus,
  legend,
}: {
  code: StockCode
  days: ReadonlyArray<WibDate>
  // The Range asked for, its first and last day.
  range: readonly [from: WibDate, to: WibDate]
  built: ReadonlyArray<boolean>
  candles: CandleColumns
  lines: ReadonlyArray<InventoryLine>
  // How the lines share the plot's height, and what their nets count, for
  // the text copy's last values.
  netAxis: NetAxis
  // The hovered or pinned day, marked with a crosshair.
  marked: number | undefined
  pinned: boolean
  selection: DaySpan | undefined
  onHover: (day: number | undefined) => void
  // A click on empty space.
  onPin: (day: number) => void
  onSelect: (span: DaySpan) => void
  // The Avg lines shown, and a line's tag hovered or left.
  avgLines: ReadonlyArray<ShownAvgLine>
  onFocus: (key: LineKey | undefined) => void
  // Laid over the plot's top left, right of the price axis.
  legend: ReactNode
}) {
  // The price under the pointer, while it is over the net plot.
  const [price, setPrice] = useState<string>()
  // The days the canvas shows: the whole Range until it zooms.
  const [view, setView] = useState<DaySpan>()
  // The plot's box, once the canvas has drawn it.
  const [plot, setPlot] = useState<PlotBox>()
  return (
    // Its height follows the screen's, as variant A's chart does (spec
    // apinrdw/kumora#925), and grows taller from 2600px; the canvas fills
    // its width, which the docked Broker summary narrows.
    <div className="@container/plot relative h-[clamp(22.5rem,62svh,53.75rem)] w-full min-w-0 overflow-hidden @min-[162.5rem]/inventory:h-[min(70svh,65rem)]">
      <div role="img" aria-label="Broker inventory chart" className="size-full">
        <ClientOnly fallback={null}>
          <Suspense fallback={null}>
            <BrokerInventoryCanvas
              code={code}
              days={days}
              range={range}
              built={built}
              candles={candles}
              lines={lines}
              scale={netAxis.scale}
              marked={marked}
              pinned={pinned}
              selection={selection}
              onHover={onHover}
              onPin={onPin}
              onSelect={onSelect}
              onPrice={setPrice}
              onView={setView}
              onPlot={setPlot}
              avgLines={avgLines}
              onFocus={onFocus}
            />
          </Suspense>
        </ClientOnly>
      </div>
      <LegendFrame plot={plot}>{legend}</LegendFrame>
      {/* Decision: the canvas has no links: the text copy carries each candle's
          (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md) */}
      <BrokerInventoryChartText
        code={code}
        days={days}
        built={built}
        candles={candles}
        lines={lines}
        netAxis={netAxis}
        marked={marked}
        pinned={pinned}
        selection={selection}
        inView={Effect.runSync(viewInRange(view, days.length))}
        pointerPrice={price}
        avgLines={avgLines}
      />
    </div>
  )
}
