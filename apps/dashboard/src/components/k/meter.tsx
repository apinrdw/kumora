import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter"

// How a bar draws its reading:
// - split: the fill is green from the start, the rest of the track red.
// - diverging: the fill runs from the middle mark, green toward the end for
//   a value above the middle, red toward the start for one below it.
const SHAPES = {
  split: {
    // The red is the rest of the row, not the track's background, which
    // would show through the green's rounded ends.
    track:
      "flex h-1.5 overflow-hidden rounded-full bg-transparent after:flex-1 after:bg-down",
    indicator: "static bg-up",
  },
  diverging: {
    track:
      "relative h-2.5 overflow-visible rounded-xs bg-background before:absolute before:inset-y-[-2px] before:left-1/2 before:w-px before:bg-border",
    // Meter sets the indicator's start and width inline, from the start;
    // `!` anchors it at the middle instead, reaching to the value.
    indicator:
      "absolute inset-y-0 rounded-xs bg-up start-1/2! w-[max(var(--meter-value)_-_50%,50%_-_var(--meter-value))]! in-data-[sign=negative]:start-auto! in-data-[sign=negative]:end-1/2 in-data-[sign=negative]:bg-down",
  },
}

// A thin bar reading a value between `min` and `max` (0 and 100 unless
// given), named `label` for screen readers and agents. `format` is the
// value's text; a percent of the range unless given.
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
      // web.css lays the root out as a 12rem-wide grid for a label and value.
      className="block min-w-0"
    >
      <MeterTrack className={SHAPES[shape].track}>
        <MeterIndicator className={SHAPES[shape].indicator} />
      </MeterTrack>
    </Meter>
  )
}
