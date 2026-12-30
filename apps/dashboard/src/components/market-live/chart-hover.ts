// What a chart's own pointer is on. Market Ocean's two charts each show the
// other's pointer as a crosshair set from code (chart-pair.ts). Lightweight
// Charts 5.2.1 reports that one as it does a resting pointer's, each time the
// chart moves or its data changes, and never that it went, so what a handler
// drew from it would stay. Every handler that shows something for a hover hears
// of it here.
import { Effect } from "effect"
import type { IChartApi, MouseEventHandler, Time } from "lightweight-charts"

import { chartPartOf } from "./chart-part"

/**
 * Tells `hovered` where the pointer is on `chart`: as it moves, as the chart
 * moves under it and, with no point, once it has left. Returns the unsubscribe.
 */
export const subscribeHover = ({
  chart,
  hovered,
}: {
  readonly chart: IChartApi
  readonly hovered: MouseEventHandler<Time>
}) =>
  Effect.sync(() => {
    // Whether the pointer is on the chart. A report with no event is about it
    // then: the pair sets no crosshair on a chart that has a pointer.
    let here = false
    const told: MouseEventHandler<Time> = (parameter) => {
      if (parameter.sourceEvent !== undefined) here = true
      else if (parameter.point === undefined) here = false
      else if (!here) return
      hovered(parameter)
    }
    const onPlot = ({ target }: MouseEvent) =>
      Effect.runSync(chartPartOf(chart, target))?._tag === "Plot"
    // A drag off the plot, which only the main button makes, takes the
    // crosshair to the plot's edge. The library leaves it there when the button
    // comes up, and reports nothing.
    let dragging = false
    const press = (event: MouseEvent) => {
      if (event.button === 0) dragging = onPlot(event)
    }
    const release = (event: MouseEvent) => {
      if (event.button !== 0 || !dragging) return
      dragging = false
      if (onPlot(event)) return
      chart.clearCrosshairPosition()
      told({ seriesData: new Map() })
    }
    const element = chart.chartElement()
    chart.subscribeCrosshairMove(told)
    element.addEventListener("mousedown", press, {
      passive: true,
      capture: true,
    })
    // After the library's own handler, on the page's root: a drag of a few px
    // is a click to it, which puts the crosshair back.
    window.addEventListener("mouseup", release, { passive: true })
    return () => {
      chart.unsubscribeCrosshairMove(told)
      element.removeEventListener("mousedown", press, { capture: true })
      window.removeEventListener("mouseup", release)
    }
  })
