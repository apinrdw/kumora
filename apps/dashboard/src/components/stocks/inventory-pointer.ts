// The Broker inventory chart's pointer (spec apinrdw/kumora#938, "Pointer"):
// hovering reads a day and the price under the pointer, a click on empty
// space pins a day, a click on a candle's body opens it, and a drag selects
// days. It reads the chart through `DayGeometry`, so it holds whatever draws
// the chart.
import { type PointerEvent, useRef, useState } from "react"

import type { DaySpan } from "@/components/stocks/broker-inventory-chart"

// A press that moves further than this many px is a drag, not a click.
const DRAG = 4

// Where the pointer is on the chart, by its client coordinates.
export interface DayGeometry {
  // The day under `x`, held to the first and last day.
  readonly dayAt: (x: number) => number | undefined
  // The price under `y`, labelled, while it is over the net plot.
  readonly priceAt: (y: number) => string | undefined
  // The day of the candle whose body is under the pointer.
  readonly candleAt: (x: number, y: number) => number | undefined
}

const ordered = (a: number, b: number): DaySpan => (a <= b ? [a, b] : [b, a])

export function useDayPointer({
  geometry,
  onHover,
  onPin,
  onSelect,
  onCandle,
  onPrice,
}: {
  geometry: () => DayGeometry | undefined
  onHover: (day: number | undefined) => void
  onPin: (day: number) => void
  onSelect: (span: DaySpan) => void
  onCandle: (day: number) => void
  onPrice: (price: string | undefined) => void
}) {
  // The drag in progress, shaded as it runs.
  const [drag, setDrag] = useState<DaySpan>()
  const [overCandle, setOverCandle] = useState(false)
  // The press in progress: where it started, and whether it became a drag.
  const press = useRef<{ x: number; day: number; drag: boolean }>(undefined)

  // A press that moved far enough drags from then on.
  const dragTo = (event: PointerEvent<HTMLElement>, day: number) => {
    const current = press.current
    if (current === undefined) return
    if (!current.drag && Math.abs(event.clientX - current.x) > DRAG) {
      current.drag = true
      // A drag released off the chart still selects.
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (!current.drag) return
    // A drag that wanders over the panels selects no text.
    document.getSelection()?.removeAllRanges()
    setDrag(ordered(current.day, day))
  }

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const day = geometry()?.dayAt(event.clientX)
      if (event.button !== 0 || day === undefined) return
      press.current = { x: event.clientX, day, drag: false }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const at = geometry()
      const day = at?.dayAt(event.clientX)
      if (day !== undefined) dragTo(event, day)
      setOverCandle(
        press.current?.drag !== true &&
          at?.candleAt(event.clientX, event.clientY) !== undefined
      )
      onPrice(at?.priceAt(event.clientY))
      onHover(day)
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const current = press.current
      press.current = undefined
      if (current === undefined) return
      const at = geometry()
      const day = at?.dayAt(event.clientX) ?? current.day
      if (current.drag) {
        setDrag(undefined)
        onSelect(ordered(current.day, day))
        return
      }
      const candle = at?.candleAt(event.clientX, event.clientY)
      if (candle === undefined) onPin(day)
      else onCandle(candle)
    },
    onPointerCancel: () => {
      press.current = undefined
      setDrag(undefined)
    },
    onPointerLeave: () => {
      if (press.current?.drag === true) return
      setOverCandle(false)
      onPrice(undefined)
      onHover(undefined)
    },
  }
  return { drag, overCandle, handlers }
}
