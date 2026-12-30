import { defineChart, lineY, ruleY } from "@tanstack/charts"
import { Chart } from "@tanstack/charts/react"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { scaleUtc } from "@tanstack/charts/scales/time"
import type { Candle } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { useMemo } from "react"

import { price, wibClock } from "@/lib/format"

// WIB is a whole number of hours from UTC, so the UTC scale's hour ticks
// fall on WIB hours too, labelled in WIB.
const tickClock = (at: Date | number) =>
  Effect.runSync(wibClock(typeof at === "number" ? at : at.getTime()))

/**
 * IHSG's 1-minute line for the day: each minute's close, over a dashed rule at
 * the `previous` close. It fills its container's height.
 */
export default function IhsgLine({
  candles,
  previous,
}: {
  candles: ReadonlyArray<Candle>
  previous: number | undefined
}) {
  const definition = useMemo(() => {
    const rows = candles.map((candle) => ({
      minute: new Date(DateTime.toEpochMillis(candle.minute)),
      close: candle.close,
    }))
    return defineChart({
      marks: [
        ruleY(previous === undefined ? [] : [previous], {
          y: (close) => close,
          stroke: "var(--text-muted)",
          strokeDasharray: "4 4",
        }),
        lineY(rows, {
          x: "minute",
          y: "close",
          stroke: "var(--semantic-info)",
          lineCap: "butt",
        }),
      ],
      scales: {
        x: { scale: scaleUtc, axis: { ticks: { format: tickClock } } },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: true,
          axis: {
            ticks: { format: (value) => Effect.runSync(price(value)) },
          },
        },
      },
    })
  }, [candles, previous])
  const first = candles[0]
  const last = candles.at(-1)
  return (
    <figure className="flex h-full flex-col gap-1">
      <div className="relative min-h-0 flex-1">
        <Chart
          definition={definition}
          ariaLabel="IHSG 1-minute line"
          // The host sets its position and a 320px height inline, so a class
          // can't make it fill.
          style={{ position: "absolute", inset: 0, height: "100%" }}
        />
      </div>
      {first !== undefined && last !== undefined && (
        <figcaption className="text-[12px] text-muted-foreground">
          {`${candles.length} one-minute closes, ${tickClock(DateTime.toEpochMillis(first.minute))} to ${tickClock(DateTime.toEpochMillis(last.minute))} WIB`}
          {previous !== undefined && ". Dashed: the previous close."}
        </figcaption>
      )}
    </figure>
  )
}
