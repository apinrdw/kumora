import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter"
import { cn } from "@workspace/ui/lib/utils"

// How a bar draws its reading:
// - split: the fill is green from the start, the rest of the track red.
const SHAPES = {
  split: {
    track: "h-1.5 overflow-hidden rounded-full bg-down",
    indicator: "h-full bg-up",
  },
}

/**
 * A thin bar reading a value between `min` and `max` (0 and 100 unless
 * given), named `label` for screen readers and agents. `format` is the
 * value's text, as ui-sdk's Meter takes it; a percent of the range unless
 * given.
 */
export function KMeter({
  label,
  value,
  min,
  max,
  format,
  shape,
  className,
}: {
  label: string
  value: number
  min?: number
  max?: number
  format?: (value: number) => string
  shape: keyof typeof SHAPES
  className?: string
}) {
  return (
    <Meter
      aria-label={label}
      value={value}
      min={min}
      max={max}
      format={format}
      className={className}
    >
      <MeterTrack className={SHAPES[shape].track}>
        <MeterIndicator className={cn(SHAPES[shape].indicator)} />
      </MeterTrack>
    </Meter>
  )
}
