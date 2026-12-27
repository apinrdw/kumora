import type { Locator } from "@playwright/test"

/**
 * The candle chart's strip of day profile columns as a viewer sees it, in CSS
 * px from the chart's top left: every canvas of the chart, laid over each
 * other as the page does.
 *
 * - `plot`: the plot's width, and `strip`, how much of it the strip covers;
 * - `bars`: the Volume column's bars, bottom one first;
 * - `deltas`: the Delta column's, bottom one first, `length` below 0 for a red
 *   one, which must end where a green one starts: at the column's `middle`;
 * - `blocks`: the TPO column's rows, bottom one first, and each one's blocks;
 * - `showing`: the green and red pixels that show on the strip but for the
 *   Delta column, over the candles, the volume pane and the time axis,
 *   and `left`, those left of it;
 * - `under`: those on the strip before what covers them is drawn.
 */
export const stripOf = (chart: Locator) =>
  chart.evaluate((host) => {
    const box = host.getBoundingClientRect()
    const canvases = [...host.querySelectorAll("canvas")]
    const plot = Math.max(
      ...canvases.map((canvas) => canvas.getBoundingClientRect().width)
    )
    const strip = Number(host.dataset.stripWidth)
    const layered = (from: ReadonlyArray<HTMLCanvasElement>) => {
      const sheet = document.createElement("canvas")
      sheet.width = Math.ceil(box.width)
      sheet.height = Math.ceil(box.height)
      const context = sheet.getContext("2d")!
      for (const canvas of from) {
        const { left, top, width, height } = canvas.getBoundingClientRect()
        if (canvas.width > 0 && canvas.height > 0)
          context.drawImage(
            canvas,
            left - box.left,
            top - box.top,
            width,
            height
          )
      }
      const { data, width } = context.getImageData(
        0,
        0,
        sheet.width,
        sheet.height
      )
      return (x: number, y: number) => {
        const at = (y * width + x) * 4
        return [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!] as const
      }
    }
    const height = Math.floor(box.height)
    const coloured = (
      pixel: ReturnType<typeof layered>,
      from: number,
      to: number
    ) => {
      let count = 0
      for (let y = 0; y < height; y++)
        for (let x = from; x < to; x++) {
          const [red, green, , alpha] = pixel(x, y)
          if (alpha >= 128 && Math.abs(green - red) > 60) count++
        }
      return count
    }
    const seen = layered(canvases)
    // Each pane's lower canvas: the one the library puts first in its cell.
    const lower = layered(
      canvases.filter((canvas) => canvas.previousElementSibling === null)
    )
    const start = Math.round(plot - strip)
    const end = Math.floor(plot)

    const swatch = document.createElement("canvas").getContext("2d")!
    const inColour = (token: string) => {
      swatch.fillStyle = getComputedStyle(host).getPropertyValue(token)
      swatch.fillRect(0, 0, 1, 1)
      const colour = swatch.getImageData(0, 0, 1, 1).data
      return (x: number, y: number) =>
        seen(x, y)
          .slice(0, 3)
          .every((channel, index) => Math.abs(channel - colour[index]!) < 12)
    }
    const isBar = inColour("--chart-volume")
    const isBlock = inColour("--text-secondary")
    const column = strip / 3
    const bars: Array<{ top: number; bottom: number; length: number }> = []
    if (strip > 0)
      for (let y = 18; y < height; y++) {
        const from = start + 6
        let x = from
        while (x < start + column && isBar(x, y)) x++
        const above = bars.at(-1)
        if (x === from) continue
        if (above?.bottom === y && above.length === x - from)
          above.bottom = y + 1
        else bars.push({ top: y, bottom: y + 1, length: x - from })
      }
    // A column's rows, from what `read` finds in each line of pixels: 0 for
    // nothing.
    const rowsOf = (read: (y: number) => number) => {
      const rows: Array<{ top: number; bottom: number; value: number }> = []
      if (strip > 0)
        for (let y = 18; y < height; y++) {
          const value = read(y)
          const above = rows.at(-1)
          if (value === 0) continue
          if (above?.bottom === y && above.value === value) above.bottom = y + 1
          else rows.push({ top: y, bottom: y + 1, value })
        }
      return rows.reverse()
    }
    const [second, third] = [start + column, start + 2 * column].map(Math.round)
    // As day-profiles.ts lays the column out: 6 px in, 4 px short.
    const middle = second! + 6 + Math.floor((column - 11) / 2)
    const inDelta = (y: number) => {
      const lengthOf = (step: 1 | -1, isSide: (x: number) => boolean) => {
        let x = middle + step
        while (x > second! && x < third! && isSide(x)) x += step
        return Math.abs(x - middle) - 1
      }
      const tint = (x: number) => seen(x, y)[1] - seen(x, y)[0]
      return (
        lengthOf(1, (x) => tint(x) > 60) - lengthOf(-1, (x) => tint(x) < -60)
      )
    }
    const inTpo = (y: number) => {
      let runs = 0
      for (let x = third! + 2; x < end; x++)
        if (isBlock(x, y) && !isBlock(x - 1, y)) runs++
      return runs
    }
    return {
      plot,
      strip,
      bars: bars.reverse(),
      deltas: rowsOf(inDelta).map(({ value, ...row }) => ({
        ...row,
        length: value,
      })),
      blocks: rowsOf(inTpo).map(({ value, ...row }) => ({
        ...row,
        count: value,
      })),
      showing: coloured(seen, start, second!) + coloured(seen, third!, end),
      under: coloured(lower, start, end),
      left: coloured(seen, 0, start),
    }
  })

/** What a column last drew: each row's lowest price and its figure. */
export const profileOf = async (
  chart: Locator,
  column: "volume" | "delta" | "tpo"
) =>
  ((await chart.getAttribute(`data-${column}-profile`)) ?? "")
    .split(" ")
    .filter((row) => row !== "")
    .map((row) => row.split(":").map(Number) as [number, number])
