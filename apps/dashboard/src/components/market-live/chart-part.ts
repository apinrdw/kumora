// Which part of a chart an event is on, as Lightweight Charts 5.2.1 itself
// tells: each part listens on an element of its own, so a press is the part's
// whose element it lands on. The line between two panes takes 4 px of the parts
// on both sides. Every module that treats a part of the chart apart asks here.
// What the library does with each gesture is in
// docs/research/lightweight-charts-gestures.md.
// Decision: a strip's chart is only as wide as the plot left of it
// (apps/dashboard/docs/adr/0203-a-strips-chart-is-only-as-wide-as-the-plot-left-of-it.md)
import { Effect } from "effect"
import type { IChartApi } from "lightweight-charts"

type ChartPart =
  // The bars, in the pane numbered from the top.
  | { readonly _tag: "Plot"; readonly pane: number }
  | { readonly _tag: "PriceAxis"; readonly pane: number }
  | { readonly _tag: "TimeAxis" }

// The part of `chart` that `target`, an event's or a finger's, is in. Undefined
// off the chart and on the parts no module treats apart: the corner under the
// price axis and the line between two panes.
// The library's chart is a table: a row for each pane, one for a line between
// two, and the time axis' last; in a row a cell for the left axis, the plot and
// the right axis.
export const chartPartOf = (chart: IChartApi, target: EventTarget | null) =>
  Effect.sync((): ChartPart | undefined => {
    const cell = target instanceof Element ? target.closest("td") : null
    if (cell === null || !chart.chartElement().contains(cell)) return undefined
    const pane = chart
      .panes()
      .findIndex((each) => each.getHTMLElement() === cell.parentElement)
    if (cell.cellIndex === 1)
      return pane === -1 ? { _tag: "TimeAxis" } : { _tag: "Plot", pane }
    return cell.cellIndex === 2 && pane !== -1
      ? { _tag: "PriceAxis", pane }
      : undefined
  })
