// From lg, the footprint chart over the candle chart is one grid whose two
// plots are equal 1fr rows. Each chart's section is a subgrid, so its header,
// legend and credit take rows of their own and the plots match whatever sits
// around them: the glossary's Charts.
//
// The grid's row gap is the sections' own 8px: a subgrid whose gap differs
// splits the difference into its outer rows, which gave the footprint plot,
// an outer row, 4px less than the candle plot, a middle one. A section's top
// margin keeps 16px above it.
const STACKED =
  "lg:grid lg:grid-cols-[minmax(0,1fr)] lg:grid-rows-[auto_auto_minmax(420px,1fr)_auto_minmax(420px,1fr)_auto] lg:gap-2"

export const SUBGRID =
  "lg:mt-2 lg:grid lg:grid-cols-[minmax(0,1fr)] lg:grid-rows-subgrid"

// The chart column's and the candle chart's lg classes: stacked only with a
// footprint chart over the candles.
export const chartColumnClass = (stacked: boolean) => (stacked ? STACKED : "")

export const candlesClass = (stacked: boolean) =>
  stacked ? `lg:row-span-3 ${SUBGRID}` : ""
