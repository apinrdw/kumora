import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter"

// How a bar draws its reading:
// - split: the fill is green from the start, the rest of the track red;
//   with no reading, the whole track muted.
// - diverging: the fill runs from the middle mark, green toward the end for
//   a value above the middle, red toward the start for one below it.
// Each is styled from the root's state attributes and `--meter-value`, never
// against the indicator's inline start and width.
interface Shape {
  readonly track: string
  readonly indicator?: string
}

const SHAPES = {
  split: {
    // The red is the rest of the row, not the track's background, which
    // would show through the green's rounded ends.
    track:
      "flex h-1.5 overflow-hidden rounded-full bg-transparent after:flex-1 after:bg-down in-data-none:after:bg-muted-foreground/80",
    indicator: "static bg-up in-data-none:hidden",
  },
  // A neutral fill from the start, amber when warned, over a dark track
  // with a mark a third of the way: 1x on a 0–3x meter.
  fill: {
    track:
      "relative flex h-1.5 overflow-hidden rounded-full bg-background before:absolute before:inset-y-0 before:left-1/3 before:w-px before:bg-border",
    indicator:
      "static rounded-full bg-neutral in-data-warn:bg-warning in-data-none:hidden",
  },
  // Meter's indicator always runs from the start, so the track draws this
  // fill itself, from the middle mark to the value.
  diverging: {
    track:
      "relative h-2.5 overflow-visible rounded-xs bg-background before:absolute before:inset-y-[-2px] before:left-1/2 before:w-px before:bg-border after:absolute after:inset-y-0 after:start-1/2 after:w-[max(var(--meter-value)_-_50%,50%_-_var(--meter-value))] after:rounded-xs after:bg-up in-data-[sign=negative]:after:start-auto in-data-[sign=negative]:after:end-1/2 in-data-[sign=negative]:after:bg-down",
  },
} satisfies Record<string, Shape>

// A thin bar reading a value between `min` and `max` (0 and 100 unless
// given), named `label` for screen readers and agents. `format` is the
// value's text; a percent of the range unless given. `none` marks a meter
// with no reading (`data-none`), which a shape may draw apart, and `warn` one
// past its warning mark (`data-warn`).
export function KMeter({
  label,
  value,
  min = 0,
  max = 100,
  format,
  shape,
  none = false,
  warn = false,
}: {
  label: string
  value: number
  min?: number
  max?: number
  format?: (value: number) => string
  shape: keyof typeof SHAPES
  none?: boolean
  warn?: boolean
}) {
  const { track, indicator }: Shape = SHAPES[shape]
  return (
    <Meter
      aria-label={label}
      value={value}
      min={min}
      max={max}
      format={format}
      data-sign={value < (min + max) / 2 ? "negative" : "positive"}
      data-none={none ? "" : undefined}
      data-warn={warn ? "" : undefined}
      // web.css lays the root out as a 12rem-wide grid for a label and value.
      className="block min-w-0"
    >
      <MeterTrack className={track}>
        {indicator !== undefined && <MeterIndicator className={indicator} />}
      </MeterTrack>
    </Meter>
  )
}
