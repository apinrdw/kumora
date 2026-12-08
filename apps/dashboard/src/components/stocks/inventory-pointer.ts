// The Broker inventory chart's pointer (spec apinrdw/kumora#938, "Pointer"):
// hovering reads a day and the price under the pointer, a click on empty
// space pins a day, a click on a candle's body opens it, and a drag selects
// days. A drag on the time axis pans it, a double click on it fits the
// whole Range, and on touch two fingers pan by their middle (#941). It reads
// the chart through `DayGeometry`, so it holds whatever draws the chart.
import { Effect } from "effect"
import { type MouseEvent, type PointerEvent, useRef, useState } from "react"

import type { DaySpan } from "@/lib/broker-inventory"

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
  // What is under the pointer: the panes, the time axis below them, or a
  // price axis beside them, which the chart stretches itself.
  readonly areaAt: (x: number, y: number) => "plot" | "time" | "price"
  // Moves the days in view as far as the pointer moved, `dx` px.
  readonly panBy: (dx: number) => void
  // Shows the whole Range.
  readonly fit: () => void
}

// A press on the plot, from where it started and whether it became a drag,
// or a press on the time axis, panning from the pointer's last x.
type Press =
  | {
      readonly kind: "days"
      readonly x: number
      readonly day: number
      drag: boolean
    }
  | { readonly kind: "pan"; x: number }

// The middle of the fingers down, by x.
const middle = (fingers: ReadonlyMap<number, number>) =>
  Effect.sync(
    () => [...fingers.values()].reduce((sum, x) => sum + x, 0) / fingers.size
  )

// The days from `a` to `b`, first to last.
const ordered = (a: number, b: number) =>
  Effect.succeed<DaySpan>(a <= b ? [a, b] : [b, a])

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
  // The press in progress.
  const press = useRef<Press>(undefined)
  // Each finger on a touch screen, by its x.
  const fingers = useRef(new Map<number, number>())
  // Where the pointer last was over the chart, until it leaves.
  const last = useRef<{ readonly x: number; readonly y: number }>(undefined)

  // A press that moved far enough drags from then on.
  const startDrag = (event: PointerEvent<HTMLElement>) => {
    const current = press.current
    if (current?.kind !== "days" || current.drag) return
    if (Math.abs(event.clientX - current.x) <= DRAG) return
    current.drag = true
    // A drag released off the chart still selects.
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const dragging = () => press.current?.kind === "days" && press.current.drag

  // What the pointer at (`x`, `y`) reads: the day under it, which a drag
  // runs to, whether it is on a candle's body, and the price under it.
  const readAt = (x: number, y: number) => {
    const at = geometry()
    const day = at?.dayAt(x)
    const current = press.current
    if (day !== undefined && current?.kind === "days" && current.drag) {
      // A drag that wanders over the panels selects no text.
      document.getSelection()?.removeAllRanges()
      setDrag(Effect.runSync(ordered(current.day, day)))
    }
    setOverCandle(!dragging() && at?.candleAt(x, y) !== undefined)
    onPrice(at?.priceAt(y))
    onHover(day)
  }

  // The view moved under the pointer: it reads where it is again, or
  // nothing once it has left. Two fingers' pan reads nothing as it runs.
  const reread = () => {
    if (fingers.current.size >= 2) return
    const at = last.current
    if (at !== undefined) {
      readAt(at.x, at.y)
      return
    }
    setOverCandle(false)
    onPrice(undefined)
    onHover(undefined)
  }

  // A second finger ends any selection and pans with the first; a finger
  // lifted leaves the others. Whether `event` is two fingers' pan.
  const twoFingers = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "touch") return false
    const all = fingers.current
    if (event.type === "pointerdown") all.set(event.pointerId, event.clientX)
    else if (event.type !== "pointermove") all.delete(event.pointerId)
    if (!all.has(event.pointerId)) return false
    // A lone finger's moves are kept too, so a second finger pans from
    // where the first has got to.
    if (all.size < 2) {
      all.set(event.pointerId, event.clientX)
      return false
    }
    press.current = undefined
    setDrag(undefined)
    const before = Effect.runSync(middle(all))
    all.set(event.pointerId, event.clientX)
    geometry()?.panBy(Effect.runSync(middle(all)) - before)
    return true
  }

  // Decision: a drag on the time axis pans; on the plot it selects days
  // (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
  const panTo = (event: PointerEvent<HTMLElement>) => {
    const current = press.current
    if (current?.kind !== "pan") return
    geometry()?.panBy(event.clientX - current.x)
    current.x = event.clientX
  }

  const pressAt = (event: PointerEvent<HTMLElement>): Press | undefined => {
    const at = geometry()
    const area = at?.areaAt(event.clientX, event.clientY)
    if (event.button !== 0 || area === "price") return undefined
    if (area === "time") {
      event.currentTarget.setPointerCapture(event.pointerId)
      return { kind: "pan", x: event.clientX }
    }
    const day = at?.dayAt(event.clientX)
    return day === undefined
      ? undefined
      : { kind: "days", x: event.clientX, day, drag: false }
  }

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (twoFingers(event)) return
      last.current = { x: event.clientX, y: event.clientY }
      press.current = pressAt(event)
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (twoFingers(event)) return
      last.current = { x: event.clientX, y: event.clientY }
      panTo(event)
      startDrag(event)
      readAt(event.clientX, event.clientY)
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      twoFingers(event)
      const current = press.current
      press.current = undefined
      if (current?.kind !== "days") return
      const at = geometry()
      const day = at?.dayAt(event.clientX) ?? current.day
      if (current.drag) {
        setDrag(undefined)
        onSelect(Effect.runSync(ordered(current.day, day)))
        return
      }
      const candle = at?.candleAt(event.clientX, event.clientY)
      if (candle === undefined) onPin(day)
      else onCandle(candle)
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      twoFingers(event)
      press.current = undefined
      setDrag(undefined)
    },
    onDoubleClick: (event: MouseEvent<HTMLElement>) => {
      const at = geometry()
      if (at?.areaAt(event.clientX, event.clientY) === "time") at.fit()
    },
    onPointerLeave: () => {
      if (dragging()) return
      last.current = undefined
      reread()
    },
  }
  return { drag, overCandle, handlers, reread }
}
