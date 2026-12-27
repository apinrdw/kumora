// The table Lightweight Charts 5.2.1 lays a chart out in, where its canvases
// hear each gesture: the prices' row, the volumes' row and the time axis', each
// with a left cell, the plot's and the right axis', and between the first two a
// line of one cell.
export const chartTable = (element: HTMLElement) => {
  const root = element.appendChild(document.createElement("div"))
  const table = root.appendChild(document.createElement("table"))
  const rowOf = (cells: number) => {
    const row = table.appendChild(document.createElement("tr"))
    const canvases = Array.from({ length: cells }, () =>
      row
        .appendChild(document.createElement("td"))
        .appendChild(document.createElement("canvas"))
    )
    return { row, canvases }
  }
  const [prices, , volumes, times] = [rowOf(3), rowOf(1), rowOf(3), rowOf(3)]
  return {
    chartElement: () => root,
    panes: () =>
      [prices, volumes].map(({ row }) => ({ getHTMLElement: () => row })),
    plot: prices.canvases[1]!,
    priceAxis: prices.canvases[2]!,
    timeAxis: times.canvases[1]!,
  }
}
