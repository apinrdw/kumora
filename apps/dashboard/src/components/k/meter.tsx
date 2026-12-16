import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter"

// How a bar draws its reading:
// - split: the fill is green from the start, the rest of the track red.
// - diverging: the fill runs from the middle mark, green toward the end for
//   a value above the middle, red toward the start for one below it.
const SHAPES = {
  split: {
    track: "h-1.5 overflow-hidden rounded-full bg-down",
    indicator: "h-full bg-up",
  },
  diverging: {
    track:
      "relative h-2.5 rounded-xs bg-background before:absolute before:inset-y-[-2px] before:left-1/2 before:w-px before:bg-border",
    // Meter sets the indicator's start and width inline, from the start;
    // `!` moves it to between the middle and the value.
    indicator:
      "absolute inset-y-0 rounded-xs bg-up in-data-[sign=negative]:bg-down [inset-inline-start:min(50%,var(--meter-value))]! w-[max(var(--meter-value)_-_50%,50%_-_var(--meter-value))]!",
  },
}

/**
 * A thin bar reading a value between `min` and `max` (0 and 100 unless
 * given), named `label` for screen readers and agents. `format` is the
 * value's text; a percent of the range unless given.
 */
export function KMeter({
  label,
  value,
  min = 0,
  max = 100,
  format,
  shape,
}: {
  label: string
  value: number
  min?: number
  max?: number
  format?: (value: number) => string
  shape: keyof typeof SHAPES
}) {
  return (
    <Meter
      aria-label={label}
      value={value}
      min={min}
      max={max}
      format={format}
      data-sign={value < (min + max) / 2 ? "negative" : "positive"}
    >
      <MeterTrack className={SHAPES[shape].track}>
        <MeterIndicator className={SHAPES[shape].indicator} />
      </MeterTrack>
    </Meter>
  )
}
