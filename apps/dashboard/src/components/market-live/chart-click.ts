// A click or a tap on a chart, and no more than that. Lightweight Charts 5.2.1
// takes the end of a pinch for a tap too: while two fingers are down it reads no
// move of the first, so that one looks as if it had held still.
import { Effect } from "effect"
import type { IChartApi, MouseEventHandler, Time } from "lightweight-charts"

/**
 * Tells `clicked` each click and tap on `chart`, in `element`, but none that ends
 * a touch of two fingers or more on it. With `doubles`, a double click too.
 * Returns the unsubscribe.
 */
export const subscribeClicks = ({
  chart,
  element,
  clicked,
  doubles = false,
}: {
  readonly chart: IChartApi
  readonly element: HTMLElement
  readonly clicked: MouseEventHandler<Time>
  readonly doubles?: boolean
}) =>
  Effect.sync(() => {
    // Whether two fingers have been on the chart since it was last free of any.
    // One held elsewhere on the page leaves a tap here a tap.
    let several = false
    const fingers = (event: TouchEvent) =>
      [...event.touches].filter(
        ({ target }) => target instanceof Node && element.contains(target)
      ).length
    const down = (event: TouchEvent) => {
      several = fingers(event) > 1
    }
    // After the library's own handler, on the page's root, told the tap: a
    // mouse's click may come next.
    const up = (event: TouchEvent) => {
      if (fingers(event) === 0) several = false
    }
    const told: MouseEventHandler<Time> = (parameter) => {
      if (!several) clicked(parameter)
    }
    element.addEventListener("touchstart", down, {
      passive: true,
      capture: true,
    })
    window.addEventListener("touchend", up, { passive: true })
    window.addEventListener("touchcancel", up, { passive: true })
    chart.subscribeClick(told)
    if (doubles) chart.subscribeDblClick(told)
    return () => {
      element.removeEventListener("touchstart", down, { capture: true })
      window.removeEventListener("touchend", up)
      window.removeEventListener("touchcancel", up)
      chart.unsubscribeClick(told)
      if (doubles) chart.unsubscribeDblClick(told)
    }
  })
