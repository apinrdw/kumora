import { defineChart, lineY } from "@tanstack/charts"
import { Chart } from "@tanstack/charts/react"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { scaleUtc } from "@tanstack/charts/scales/time"
import type { Candle } from "@workspace/relay"
import { DateTime, Effect } from "effect"
import { useMemo } from "react"

import { price, wibClock } from "@/lib/format"

const HEIGHT = 140

// WIB is a whole number of hours from UTC, so the UTC scale's hour ticks
// fall on WIB hours too, labelled in WIB.
const tickClock = (at: Date | number) =>
  Effect.runSync(wibClock(typeof at === "number" ? at : at.getTime()))

/** IHSG's 1-minute line for the day: each minute's close. */
export function IhsgLine({ candles }: { candles: ReadonlyArray<Candle> }) {
  const definition = useMemo(() => {
    const rows = candles.map((candle) => ({
      minute: new Date(DateTime.toEpochMillis(candle.minute)),
      close: candle.close,
    }))
    return defineChart({
      marks: [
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
  }, [candles])
  const first = candles[0]
  const last = candles.at(-1)
  return (
    <figure className="flex flex-col gap-1">
      <Chart
        definition={definition}
        height={HEIGHT}
        ariaLabel="IHSG 1-minute line"
      />
      {first !== undefined && last !== undefined && (
        <figcaption className="text-[12px] text-muted-foreground">
          {`${candles.length} one-minute closes, ${tickClock(DateTime.toEpochMillis(first.minute))} to ${tickClock(DateTime.toEpochMillis(last.minute))} WIB`}
        </figcaption>
      )}
    </figure>
  )
}
