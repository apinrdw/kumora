import { Effect } from "effect"
import type { ITimeScaleApi, Logical, Time } from "lightweight-charts"

// Where a logical position sits on `timeScale`, in CSS px. Lightweight
// Charts 5.2.1's logicalToCoordinate returns 0 for a fractional position, so
// this starts from its whole time point's coordinate and adds the fraction
// of the bar spacing.
export const logicalX = Effect.fnUntraced(function* (
  timeScale: ITimeScaleApi<Time>,
  logical: number
) {
  const whole = Math.floor(logical)
  const centre = timeScale.logicalToCoordinate(whole as Logical)
  if (centre === null) return null
  return centre + (logical - whole) * timeScale.options().barSpacing
})
